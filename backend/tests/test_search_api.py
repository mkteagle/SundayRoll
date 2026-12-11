import sqlite3
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

import search_api
from search_api import Facets, browse, by_catalog_context, by_text, by_vector, candidate_pool, merge


class FacetValidationTests(unittest.TestCase):
    def test_rejects_an_unknown_media_kind(self):
        with self.assertRaises(HTTPException):
            Facets(media="videos; DROP TABLE photos")

    def test_a_cluster_without_its_category_is_ambiguous(self):
        with self.assertRaises(HTTPException):
            Facets(cluster_id="c1")

    def test_no_filters_means_no_active_facets(self):
        self.assertFalse(Facets().active)
        self.assertTrue(Facets(media="video").active)
        self.assertTrue(Facets(date_from="2024-01-01").active)

    def test_every_filter_value_is_a_bound_parameter(self):
        clauses, params = Facets(media="video", date_from="2024-01-01",
                                 date_to="2024-12-31", cluster_id="c1",
                                 category="people", album_id="a1").where()
        sql = " AND ".join(clauses)
        self.assertEqual(sql.count("%s"), len(params))
        for value in ("video", "c1", "people", "a1"):
            self.assertNotIn(f"'{value}'", sql)

    def test_rejects_an_unknown_date_field(self):
        with self.assertRaises(HTTPException):
            Facets(date_field="created_at; DROP TABLE photos")

    def test_taken_and_added_target_different_columns(self):
        taken, _ = Facets(date_from="2024-01-01").where()
        added, _ = Facets(date_from="2024-01-01", date_field="added").where()
        self.assertIn("COALESCE(p.taken_at,p.created_at) >= %s", " AND ".join(taken))
        self.assertIn("p.created_at >= %s", " AND ".join(added))
        self.assertNotIn("COALESCE", " AND ".join(added).split("WHERE")[-1].split(">=")[0])

    def test_the_end_of_the_range_includes_that_whole_day(self):
        clauses, _ = Facets(date_to="2024-12-31").where()
        self.assertIn("< (%s::date + 1)", " AND ".join(clauses))


class CandidatePoolTests(unittest.TestCase):
    def test_widens_the_pool_when_facets_will_discard_candidates(self):
        self.assertGreater(candidate_pool(60, Facets(media="video")),
                           candidate_pool(60, Facets()))

    def test_is_capped_so_a_large_limit_cannot_scan_the_table(self):
        self.assertEqual(candidate_pool(200, Facets(media="video")), search_api.MAX_CANDIDATES)


class EfSearchTests(unittest.TestCase):
    """pgvector caps an HNSW scan at hnsw.ef_search candidates (default 40), so
    a LIMIT above that returns short unless ef_search is raised with it.
    Verified against real data: asking for 200 returned exactly 40."""

    def test_ef_search_covers_the_candidate_pool(self):
        from search_api import ef_search_for
        for limit in (10, 60, 200):
            for facets in (Facets(), Facets(media="video")):
                pool = candidate_pool(limit, facets)
                self.assertGreaterEqual(ef_search_for(pool), min(pool, search_api.MAX_EF_SEARCH))

    def test_ef_search_is_clamped_to_pgvectors_ceiling(self):
        from search_api import ef_search_for
        self.assertEqual(ef_search_for(10_000), search_api.MAX_EF_SEARCH)
        self.assertEqual(ef_search_for(0), 1)

    def test_ef_search_is_always_an_integer_since_it_is_inlined_into_sql(self):
        from search_api import ef_search_for
        for value in (5, 5.9, "7"):
            self.assertIsInstance(ef_search_for(value), int)

    def test_the_vector_query_raises_ef_search_before_the_scan(self):
        query = Mock(return_value=[])
        by_vector(query, [0.1] * 512, Facets(), limit=60)
        sql, params = query.call_args.args
        self.assertIn("SET LOCAL hnsw.ef_search", sql)
        # It must come before the CTE, and be at least the LIMIT the CTE uses.
        self.assertLess(sql.index("SET LOCAL hnsw.ef_search"), sql.index("WITH nearest AS ("))
        setting = int(sql.split("hnsw.ef_search = ")[1].split(";")[0])
        pool = candidate_pool(60, Facets())
        self.assertGreaterEqual(setting, min(pool, search_api.MAX_EF_SEARCH))


class QueryShapeTests(unittest.TestCase):
    def test_visual_pages_keep_the_same_candidate_pool_at_deeper_offsets(self):
        query = Mock(return_value=[])
        by_vector(query, [0.1] * 512, Facets(), limit=33, page_offset=0)
        first_sql, first_params = query.call_args.args
        by_vector(query, [0.1] * 512, Facets(), limit=33, page_offset=224)
        next_sql, next_params = query.call_args.args
        self.assertEqual(first_sql, next_sql)
        self.assertEqual(first_params[:-1], next_params[:-1])
        self.assertEqual(next_params[-2:], (33, 224))

    def test_vector_search_keeps_the_ann_scan_unfiltered_so_the_index_is_used(self):
        query = Mock(return_value=[])
        by_vector(query, [0.1] * 512, Facets(media="photo"), limit=10)
        sql, params = query.call_args.args
        # The CTE that hits the ANN index must stay a bare nearest-neighbour
        # scan; a facet predicate inside it would stop the index being used.
        cte = sql[sql.index("WITH nearest AS ("):sql.index("SELECT p.id::text AS photo_id")]
        self.assertIn("ORDER BY pe.clip_embedding <=>", cte)
        self.assertNotIn("media_kind", cte)
        # The facet still applies, just outside the CTE.
        self.assertIn("p.media_kind = %s", sql)
        self.assertEqual(sql.count("%s"), len(params))

    def test_person_facet_reaches_photos_through_every_legacy_identity(self):
        clauses, _ = Facets(cluster_id="c1", category="people").where()
        sql = " AND ".join(clauses)
        self.assertIn("p.legacy_photo_id", sql)
        self.assertIn("f.provider_key", sql)

    def test_browse_rejects_an_unknown_sort(self):
        with self.assertRaises(HTTPException):
            browse(Mock(return_value=[]), Facets(), sort="id; DROP TABLE photos")


class MergeTests(unittest.TestCase):
    def test_earlier_result_sets_win_and_photos_never_repeat(self):
        people = [{"photo_id": "a", "match_type": "person"}]
        visual = [{"photo_id": "a", "match_type": "visual"}, {"photo_id": "b"}]
        merged = merge(people, visual, limit=10)
        self.assertEqual([row["photo_id"] for row in merged], ["a", "b"])
        self.assertEqual(merged[0]["match_type"], "person")

    def test_stops_at_the_limit(self):
        rows = [{"photo_id": str(n)} for n in range(50)]
        self.assertEqual(len(merge(rows, limit=10)), 10)


class AgainstSqliteTests(unittest.TestCase):
    """Exercise browse and by_text against a real relational engine."""

    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE photos (id TEXT, legacy_photo_id TEXT, media_type TEXT,
                title TEXT, original_filename TEXT, taken_at TEXT, created_at TEXT,
                description TEXT DEFAULT '',
                media_kind TEXT GENERATED ALWAYS AS (
                    CASE WHEN media_type LIKE 'video/%' THEN 'video' ELSE 'photo' END) STORED,
                duration_seconds REAL, live_photo_content_id TEXT);
            CREATE TABLE photo_copies (photo_id TEXT, provider TEXT, status TEXT,
                provider_key TEXT, remote_url TEXT);
            CREATE TABLE albums (id TEXT, name TEXT);
            CREATE TABLE album_photos (album_id TEXT, photo_id TEXT);
            INSERT INTO photos (id,media_type,title,original_filename,taken_at,created_at) VALUES
                ('p1','image/jpeg','Beach day','beach.jpg','2024-06-01','2024-06-01'),
                ('p2','video/mp4','Beach video','beach.mp4','2024-07-01','2024-07-01'),
                ('p3','image/jpeg','Snow','snow.jpg','2023-01-01','2023-01-01');
            INSERT INTO photo_copies VALUES
                ('p1','nas','available','k1',NULL),
                ('p2','nas','available','k2',NULL),
                ('p3','nas','available','k3',NULL);
        """)

    def tearDown(self):
        self.db.close()

    def query(self, sql, params=()):
        sql = (sql.replace("p.id::text", "CAST(p.id AS TEXT)")
                  .replace("ILIKE", "LIKE")
                  .replace("(%s::date + 1)", "date(%s,'+1 day')")
                  .replace("%s", "?"))
        return [dict(row) for row in self.db.execute(sql, params)]

    def test_browse_with_no_facets_returns_everything_newest_first(self):
        rows = browse(self.query, Facets(), limit=10)
        self.assertEqual([r["photo_id"] for r in rows], ["p2", "p1", "p3"])

    def test_video_facet_isolates_the_video(self):
        rows = browse(self.query, Facets(media="video"), limit=10)
        self.assertEqual([r["photo_id"] for r in rows], ["p2"])

    def test_video_filter_excludes_live_photo_motion(self):
        self.db.execute("UPDATE photos SET live_photo_content_id='pair-id' WHERE id='p2'")
        self.assertEqual(browse(self.query, Facets(media="video")), [])
        self.assertEqual([row["photo_id"] for row in browse(self.query, Facets(media="live_photo"))], ["p2"])

    def test_date_range_is_inclusive_of_the_final_day(self):
        rows = browse(self.query, Facets(date_from="2024-06-01", date_to="2024-06-01"), limit=10)
        self.assertEqual([r["photo_id"] for r in rows], ["p1"])

    def test_import_date_filter_finds_a_bulk_import_of_old_photos(self):
        # A Takeout import: everything arrives today, but was taken years ago.
        self.db.execute("INSERT INTO photos (id,media_type,title,original_filename,"
                        "taken_at,created_at) VALUES ('p4','image/jpeg','Old','old.jpg',"
                        "'1998-05-01','2024-08-01')")
        self.db.execute("INSERT INTO photo_copies VALUES ('p4','nas','available','k4',NULL)")

        by_import = browse(self.query, Facets(date_from="2024-08-01", date_to="2024-08-01",
                                             date_field="added"), limit=10)
        by_capture = browse(self.query, Facets(date_from="2024-08-01", date_to="2024-08-01"), limit=10)

        self.assertEqual([r["photo_id"] for r in by_import], ["p4"])
        self.assertEqual(by_capture, [])

    def test_text_search_reaches_videos_which_have_no_embeddings(self):
        rows = by_text(self.query, "beach", Facets(media="video"), limit=10)
        self.assertEqual([r["photo_id"] for r in rows], ["p2"])

    def test_text_and_media_facet_combine(self):
        rows = by_text(self.query, "beach", Facets(), limit=10)
        self.assertEqual({r["photo_id"] for r in rows}, {"p1", "p2"})

    def test_cursor_pages_past_200_title_matches_without_duplicates(self):
        rows = [(f"wreath-{i}", "image/jpeg", "Wreath", "wreath.jpg", "2024-01-01", "2024-01-01")
                for i in range(237)]
        self.db.executemany(
            "INSERT INTO photos (id,media_type,title,original_filename,taken_at,created_at) VALUES (?,?,?,?,?,?)",
            rows,
        )
        self.db.executemany("INSERT INTO photo_copies VALUES (?,'nas','available',?,NULL)",
                            [(row[0], row[0]) for row in rows])
        source = lambda size, offset: by_text(self.query, "wreath", Facets(), size, offset)
        cursor = search_api.SearchCursor(0, 0)
        paged = []
        while cursor is not None:
            page, cursor = search_api.read_page([source], cursor, 32)
            self.assertLessEqual(len(page), 32)
            paged.extend(row["photo_id"] for row in page)
        self.assertEqual(len(paged), 237)
        self.assertEqual(len(set(paged)), 237)

    def test_cursor_keeps_lookahead_at_the_start_of_the_next_ranked_source(self):
        first = [{"photo_id": "a"}, {"photo_id": "b"}]
        second = [{"photo_id": "c"}]
        sources = [lambda size, offset: first[offset:offset + size],
                   lambda size, offset: second[offset:offset + size]]
        page, cursor = search_api.read_page(sources, search_api.SearchCursor(0, 0), 2)
        self.assertEqual(page, first)
        self.assertEqual(cursor, search_api.SearchCursor(1, 0))
        self.assertEqual(search_api.read_page(sources, cursor, 2), (second, None))

    def test_text_finds_separated_terms_and_ranks_a_phrase_first(self):
        self.db.execute("UPDATE photos SET title='Beach day video' WHERE id='p2'")
        self.db.execute("UPDATE photos SET title='Beach video by day' WHERE id='p1'")
        rows = by_text(self.query, "beach day", Facets(), limit=10)
        self.assertEqual([row["photo_id"] for row in rows], ["p2", "p1"])

    def test_filename_punctuation_is_matched_literally(self):
        self.db.execute("UPDATE photos SET original_filename='beach_1.jpg' WHERE id='p1'")
        self.db.execute("UPDATE photos SET original_filename='beacha1.mp4' WHERE id='p2'")
        self.assertEqual([row["photo_id"] for row in by_text(self.query, "beach_1", Facets())], ["p1"])

    def test_catalog_context_reaches_captions_folders_and_albums_without_embeddings(self):
        self.db.execute("UPDATE photos SET description='Keeping bees' WHERE id='p1'")
        self.db.execute("UPDATE photo_copies SET provider_key='library/Bees/IMG_1234.mp4' WHERE photo_id='p2'")
        self.db.execute("INSERT INTO albums VALUES ('album1','Backyard bees')")
        self.db.execute("INSERT INTO album_photos VALUES ('album1','p1'), ('album1','p3')")
        self.assertEqual(by_text(self.query, "bees", Facets()), [])
        results = by_catalog_context(self.query, "bees", Facets())
        self.assertEqual([row["photo_id"] for row in results], ["p2", "p1", "p3"])
        videos = by_catalog_context(self.query, "bees", Facets(media="video"))
        self.assertEqual([row["photo_id"] for row in videos], ["p2"])


if __name__ == "__main__":
    unittest.main()
