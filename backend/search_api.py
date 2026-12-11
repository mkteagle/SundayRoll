"""Faceted catalog search: free text crossed with media, date, person and album.

Anchored on `photos` rather than `detections`, so videos are searchable at all.
Detections and embeddings key photos by TEXT — a Flickr id for the legacy
library, a UUID string for anything uploaded since — so every join out to them
goes through `photo_ref_ids`, which lists the identities one catalog row can
be known by.

Ranking free text against pgvector is in tension with filtering: an ANN index
answers "nearest to this vector" and cannot also apply a WHERE clause. So text
searches take the nearest OVERFETCH x limit candidates from the index and
filter those, widening the pool when facets are active. With no text at all
the facets stand alone and the query is a plain indexed range scan.
"""
from dataclasses import dataclass
import json
import re

from fastapi import HTTPException

from library_junk import visibility
from live_photos import MEDIA_KINDS, media_predicate

# How many ANN candidates to pull per requested result. Filtering happens after
# the index answers, so a selective facet needs a wider pool to fill a page.
OVERFETCH = 8
OVERFETCH_WITH_FACETS = 24
MAX_CANDIDATES = 2000

# pgvector caps an HNSW scan at hnsw.ef_search candidates, and the default is
# 40 — so a LIMIT above that silently returns fewer rows than asked for, no
# matter how wide the overfetch. ef_search must therefore be raised to at least
# the candidate pool on every vector query. 1000 is pgvector's own ceiling.
MAX_EF_SEARCH = 1000

JOINS = """
FROM photos p
LEFT JOIN photo_copies n ON n.photo_id=p.id AND n.provider='nas' AND n.status='available'
LEFT JOIN photo_copies f ON f.photo_id=p.id AND f.provider='flickr' AND f.status='available'
"""
AVAILABLE = "(n.photo_id IS NOT NULL OR f.photo_id IS NOT NULL)"

# The identities this catalog row may be stored under in the ML-era tables.
PHOTO_REF_IDS = "ARRAY[p.id::text, p.legacy_photo_id, f.provider_key]"

SELECT_COLUMNS = """p.id::text AS photo_id,
    COALESCE(NULLIF(p.title,''),p.original_filename,'Untitled') AS photo_title,
    COALESCE(p.taken_at,p.created_at) AS date_taken,
    p.media_kind, p.duration_seconds,
    f.remote_url AS flickr_url"""

# Which date a range filter applies to. "taken" is when the camera shot it;
# "added" is when it landed in Kindred, which is the one you want after a bulk
# import where everything shares an import date but spans decades of capture.
TAKEN = "COALESCE(p.taken_at,p.created_at)"
DATE_FIELDS = {"taken": TAKEN, "added": "p.created_at"}
SORTS = {"newest": "DESC", "oldest": "ASC"}


class Facets:
    """Validated filter set. Ordering of `params` follows the SQL it builds."""

    def __init__(self, media="all", date_from=None, date_to=None,
                 cluster_id=None, category=None, album_id=None, date_field="taken",
                 junk="all", viewer_id=None, excluded_clusters=()):
        if media not in MEDIA_KINDS:
            raise HTTPException(400, "media must be all, photo, video, or live_photo")
        if date_field not in DATE_FIELDS:
            raise HTTPException(400, "date_field must be taken or added")
        if cluster_id and not category:
            raise HTTPException(400, "category is required alongside cluster_id")
        self.media = media
        self.date_field = date_field
        self.date_column = DATE_FIELDS[date_field]
        self.date_from = date_from
        self.date_to = date_to
        self.cluster_id = cluster_id
        self.category = category
        self.album_id = album_id
        self.junk = junk
        self.viewer_id = viewer_id
        self.excluded_clusters = excluded_clusters

    @property
    def active(self):
        return bool(self.media != "all" or self.date_from or self.date_to
                    or self.cluster_id or self.album_id)

    def where(self):
        """Return (sql_fragments, params) for everything except the text match."""
        clauses, params = [AVAILABLE], []
        if self.media != "all":
            media_sql, media_params = media_predicate(self.media)
            clauses.append(media_sql)
            params.extend(media_params)
        if self.date_from:
            clauses.append(f"{self.date_column} >= %s")
            params.append(self.date_from)
        if self.date_to:
            # Callers pass a plain date; make the range inclusive of that day.
            clauses.append(f"{self.date_column} < (%s::date + 1)")
            params.append(self.date_to)
        cluster_membership = f"""
                SELECT 1 FROM detections d
                JOIN detection_clusters dc ON dc.detection_id = d.id
                WHERE d.photo_id = ANY({PHOTO_REF_IDS})"""
        if self.cluster_id and self.category == "pets":
            clauses.append("FALSE")
        elif self.cluster_id:
            clauses.append(f"EXISTS ({cluster_membership} AND dc.cluster_id = %s AND dc.category = %s)")
            params += [self.cluster_id, self.category]
        for cluster_id, category in self.excluded_clusters:
            clauses.append(f"NOT EXISTS ({cluster_membership} AND dc.cluster_id = %s AND dc.category = %s)")
            params += [cluster_id, category]
        if self.album_id:
            clauses.append("EXISTS (SELECT 1 FROM album_photos ap "
                           "WHERE ap.photo_id = p.id AND ap.album_id = %s)")
            params.append(self.album_id)
        if self.junk != "all":
            junk_sql, junk_params = visibility(self.junk, self.viewer_id)
            clauses.append(junk_sql)
            params += junk_params
        return clauses, params


@dataclass(frozen=True)
class SearchCursor:
    source: int
    offset: int

    @classmethod
    def parse(cls, value):
        if not re.fullmatch(r"[0-4]:[0-9]{1,10}", value):
            raise HTTPException(400, "Invalid search cursor")
        return cls(*map(int, value.split(":")))

    def encode(self):
        return f"{self.source}:{self.offset}"


def read_page(sources, cursor, limit):
    """Read disjoint ranked sources, with one row of lookahead per page."""
    results = []
    for index in range(cursor.source, len(sources)):
        offset = cursor.offset if index == cursor.source else 0
        remaining = limit - len(results)
        rows = sources[index](remaining + 1, offset)
        results.extend(rows[:remaining])
        if len(rows) > remaining:
            return results, SearchCursor(index, offset + remaining)
    return results, None


def browse(query, facets, sort="newest", limit=60, offset=0):
    """Facets with no free text: an indexed range scan, newest first."""
    if sort not in SORTS:
        raise HTTPException(400, "sort must be newest or oldest")
    clauses, params = facets.where()
    rows = query(
        f"""SELECT {SELECT_COLUMNS} {JOINS} WHERE {' AND '.join(clauses)}
            ORDER BY COALESCE(p.taken_at,p.created_at) {SORTS[sort]}, p.id {SORTS[sort]}
            LIMIT %s OFFSET %s""",
        tuple(params + [limit, offset]),
    )
    return [dict(row) for row in rows]


def by_people(query, people, facets, sort="newest", limit=60, offset=0):
    """Find distinct photos for matched people across albums, face groups, and tags."""
    if sort not in SORTS:
        raise HTTPException(400, "sort must be newest or oldest")
    clauses, params = facets.where()
    profiles = json.dumps([{"name": person.display_name, "keys": person.keys} for person in people])
    rows = query(
        f"""WITH aliases AS (
                SELECT profile.name, unnest(profile.keys) AS key
                FROM jsonb_to_recordset(%s::jsonb) AS profile(name text, keys text[])
            ), person_albums AS (
                SELECT a.album_id, a.display_name, a.photo_count, aliases.name
                FROM ugreen_people_albums a JOIN aliases ON aliases.key = lower(btrim(a.display_name))
            ), face_refs AS (
                SELECT DISTINCT d.photo_id, aliases.name FROM clusters c
                JOIN aliases ON aliases.key = lower(btrim(c.label))
                JOIN detection_clusters dc ON dc.cluster_id = c.id AND dc.category = c.category
                JOIN detections d ON d.id = dc.detection_id
                WHERE c.category = 'people'
            ), matches AS (
                SELECT membership.photo_id, a.name FROM person_albums a
                JOIN ugreen_people_photos membership USING (album_id)
                UNION ALL
                SELECT tags.photo_id, aliases.name FROM photo_people_tags tags
                JOIN aliases ON aliases.key = lower(btrim(tags.name))
                UNION ALL
                SELECT hit.id, r.name FROM face_refs r
                CROSS JOIN LATERAL (
                    SELECT id FROM photos WHERE id = CASE
                        WHEN r.photo_id ~ '^[0-9a-f]{{8}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{12}}$'
                        THEN r.photo_id::uuid END
                    UNION ALL
                    SELECT id FROM photos WHERE legacy_photo_id = r.photo_id
                    UNION ALL
                    SELECT photo_id FROM photo_copies
                    WHERE provider = 'flickr' AND status = 'available' AND provider_key = r.photo_id
                ) hit
            ), matched AS (
                SELECT m.photo_id, min(m.name) AS name FROM matches m
                WHERE NOT EXISTS (
                    SELECT 1 FROM ugreen_people_mismatches correction
                    JOIN person_albums a ON a.album_id = correction.album_id
                    WHERE correction.photo_id = m.photo_id AND a.name = m.name
                )
                GROUP BY m.photo_id
            )
            SELECT {SELECT_COLUMNS}, matched.name AS match_name, (
                SELECT album_id::text FROM person_albums a WHERE a.name = matched.name
                ORDER BY (lower(btrim(a.display_name)) = lower(matched.name)) DESC,
                         photo_count DESC, album_id LIMIT 1
            ) AS match_person_album_id
            {JOINS} JOIN matched ON matched.photo_id = p.id
            WHERE {' AND '.join(clauses)}
            ORDER BY {TAKEN} {SORTS[sort]}, p.id {SORTS[sort]}
            LIMIT %s OFFSET %s""",
        (profiles, *params, limit, offset),
    )
    return [dict(row, match_type="person", match_category="people", distance=0.0) for row in rows]


def candidate_pool(limit, facets):
    """How many ANN candidates to ask the vector index for."""
    factor = OVERFETCH_WITH_FACETS if facets.active else OVERFETCH
    return min(limit * factor, MAX_CANDIDATES)


def ef_search_for(pool):
    """Search-list size for an HNSW scan expected to yield `pool` candidates.

    Must be >= the LIMIT or the index returns short. Kept an int and clamped so
    it can be inlined into SQL — it is derived from our own constants, never
    from caller input.
    """
    return max(1, min(int(pool), MAX_EF_SEARCH))


def by_vector(query, embedding, facets, limit=60, *, page_offset=None):
    """Rank by CLIP distance, then apply facets to the candidate pool.

    The inner query is what touches the ANN index: it must stay a bare
    ORDER BY <-> ... LIMIT over photo_embeddings for the index to be used.
    """
    clauses, params = facets.where()
    # Keep the ANN candidate set fixed across pages. The rank window can then
    # advance without having earlier candidates jump ahead on deeper pages.
    pool = MAX_EF_SEARCH if page_offset is not None else candidate_pool(limit, facets)
    rows = query(
        f"""SET LOCAL hnsw.ef_search = {ef_search_for(pool)};
            WITH nearest AS (
                SELECT pe.photo_id, pe.clip_embedding <=> %s AS distance
                FROM photo_embeddings pe
                ORDER BY pe.clip_embedding <=> %s
                LIMIT %s
            ),
            matched AS (
                SELECT hit.id, MIN(nearest.distance) AS distance
                FROM nearest
                CROSS JOIN LATERAL (
                    SELECT id FROM photos WHERE id = CASE
                        WHEN nearest.photo_id ~ '^[0-9a-f]{{8}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{12}}$'
                        THEN nearest.photo_id::uuid END
                    UNION ALL
                    SELECT id FROM photos WHERE legacy_photo_id = nearest.photo_id
                    UNION ALL
                    SELECT photo_id FROM photo_copies
                    WHERE provider = 'flickr' AND status = 'available'
                      AND provider_key = nearest.photo_id
                ) hit
                GROUP BY hit.id
            )
            SELECT {SELECT_COLUMNS}, matched.distance {JOINS}
            JOIN matched ON matched.id = p.id
            WHERE {' AND '.join(clauses)}
            ORDER BY matched.distance ASC, p.id LIMIT %s OFFSET %s""",
        tuple([embedding, embedding, pool] + params + [limit, page_offset or 0]),
    )
    return [dict(row) for row in rows]


def escape_like(text):
    return text.replace("!", "!!").replace("%", "!%").replace("_", "!_")


def by_text(query, text, facets, limit=60, offset=0):
    """Match title and filename terms, with intact phrases ranked first."""
    clauses, params = facets.where()
    phrase = f"%{escape_like(text)}%"
    terms = list(dict.fromkeys(text.split()))
    # Bound the work for pasted paragraphs. A single term uses the same
    # predicate as a phrase and can go straight to the date tiebreaker.
    predicate = "(p.title ILIKE %s ESCAPE '!' OR p.original_filename ILIKE %s ESCAPE '!')"
    if 2 <= len(terms) <= 8:
        clauses.extend(predicate for _ in terms)
        for term in terms:
            pattern = f"%{escape_like(term)}%"
            params.extend([pattern, pattern])
        phrase_order = f"CASE WHEN {predicate} THEN 0 ELSE 1 END, "
        params.extend([phrase, phrase])
    else:
        clauses.append(predicate)
        params.extend([phrase, phrase])
        phrase_order = ""
    rows = query(
        f"""SELECT {SELECT_COLUMNS} {JOINS}
            WHERE {' AND '.join(clauses)}
            ORDER BY {phrase_order}COALESCE(p.taken_at,p.created_at) DESC, p.id DESC
            LIMIT %s OFFSET %s""",
        tuple(params + [limit, offset]),
    )
    return [dict(row) for row in rows]


def by_catalog_context(query, text, facets, limit=60, offset=0):
    """Find photos by their captions, NAS paths, or album names before ML indexing."""
    pattern = f"%{escape_like(text)}%"
    clauses, params = facets.where()
    rows = query(
        f"""WITH matches AS (
                SELECT id AS photo_id FROM photos
                WHERE description <> '' AND description ILIKE %s ESCAPE '!'
                UNION
                SELECT photo_id FROM photo_copies
                WHERE provider = 'nas' AND status = 'available'
                  AND provider_key ILIKE %s ESCAPE '!'
                UNION
                SELECT ap.photo_id FROM albums a
                JOIN album_photos ap ON ap.album_id = a.id
                WHERE a.name ILIKE %s ESCAPE '!'
            )
            SELECT {SELECT_COLUMNS} {JOINS}
            JOIN matches ON matches.photo_id = p.id
            WHERE {' AND '.join(clauses)}
            ORDER BY COALESCE(p.taken_at,p.created_at) DESC, p.id DESC
            LIMIT %s OFFSET %s""",
        tuple([pattern, pattern, pattern, *params, limit, offset]),
    )
    return [dict(row) for row in rows]


def merge(*result_sets, limit):
    """Concatenate ranked result sets, keeping the first hit for each photo."""
    seen, merged = set(), []
    for results in result_sets:
        for row in results:
            if row["photo_id"] in seen:
                continue
            seen.add(row["photo_id"])
            merged.append(row)
            if len(merged) >= limit:
                return merged
    return merged
