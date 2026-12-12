"""List originals whose preview attempt produced a saved error."""


def failures(query, after, limit):
    params = (after, limit + 1) if after else (limit + 1,)
    cursor = "AND photo_id > %s::uuid" if after else ""
    rows = query(f"""
        SELECT photo_id::text AS photo_id, relative_path, preview_error AS reason
        FROM nas_source_files
        WHERE preview_ready_at IS NULL AND preview_error IS NOT NULL
        {cursor}
        ORDER BY nas_source_files.photo_id
        LIMIT %s
    """, params)
    page = rows[:limit]
    return {
        "failures": page,
        "next_cursor": page[-1]["photo_id"] if len(rows) > limit else None,
    }
