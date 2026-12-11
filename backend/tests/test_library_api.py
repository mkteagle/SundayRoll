from __future__ import annotations as _future_annotations

import ast
import asyncio
from io import BytesIO
from pathlib import Path
import sqlite3
import tempfile
import os
import uuid
import unittest
from unittest.mock import Mock

from fastapi import HTTPException
from fastapi.responses import FileResponse
from library_api import counts, gallery, is_favorite, visible_counts, years
from library_junk import keep
from search_api import Facets, browse


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.row_factory = sqlite3.Row
        self.db.executescript('''
            CREATE TABLE photos (id TEXT, legacy_photo_id TEXT, media_type TEXT,
                title TEXT, original_filename TEXT, taken_at TEXT, created_at TEXT,
                media_kind TEXT GENERATED ALWAYS AS (
                    CASE WHEN media_type LIKE 'video/%' THEN 'video' ELSE 'photo' END) STORED,
                duration_seconds REAL, junk_classification TEXT, live_photo_content_id TEXT);
            CREATE TABLE photo_copies (photo_id TEXT, provider TEXT, status TEXT,
                provider_key TEXT, remote_url TEXT);
            CREATE TABLE processed_photos (photo_id TEXT);
            CREATE TABLE photo_favorites (photo_id TEXT, user_id TEXT, created_at TEXT);
            INSERT INTO photo_favorites VALUES ('b','u1','2024'),('c','u2','2024');
            CREATE TABLE users (id TEXT, hide_library_junk BOOLEAN);
            INSERT INTO users VALUES ('u1', TRUE), ('u2', FALSE);
            INSERT INTO photos (id,legacy_photo_id,media_type,title,original_filename,
                taken_at,created_at,duration_seconds) VALUES
                ('a',NULL,'image/heic','A','a.heic','2020-05-01','2024-01-01',NULL),
                ('b',NULL,'image/jpeg','B','b.jpg','2021-07-15','2024-01-01',NULL),
                ('c',NULL,'video/mp4','C','c.mp4','2022-03-02','2024-01-01',12.5),
                ('d',NULL,'image/jpeg','D','d.jpg','2023-01-01','2024-01-01',NULL);
            INSERT INTO photo_copies VALUES
                ('a','nas','available','a/original.heic',NULL),
                ('b','nas','available','b/original.jpg',NULL),
                ('b','flickr','available','123','https://flickr.test/123'),
                ('c','nas','available','c/original.mp4',NULL);
            INSERT INTO processed_photos VALUES ('a'),('123'),('b');
        ''')

    def tearDown(self):
        self.db.close()

    def query(self, sql, params=()):
        # SQLite supports the relational query and FILTER; adapt parameter/cast syntax.
        sql = (sql.replace('p.id::text', 'CAST(p.id AS TEXT)')
                  .replace('EXTRACT(YEAR FROM p.taken_at)::int',
                           "CAST(substr(p.taken_at,1,4) AS INTEGER)")
                  .replace("(%s::date + 1)", "date(%s,'+1 day')")
                  .replace('%s', '?'))
        return [dict(row) for row in self.db.execute(sql, params)]

    def test_counts_do_not_double_count_mirrors_or_require_flickr_for_indexing(self):
        self.assertEqual(counts(self.query), dict(total_files=3, photos=2, videos=1, live_photos=0,
            on_nas=3, on_flickr=1, indexed_photos=2, pending_index=0))

    def test_junk_defaults_are_per_viewer_and_keep_survives_future_scans(self):
        self.query("UPDATE photos SET junk_classification='screenshot' WHERE id='b'")
        hidden = gallery(self.query, 'newest', 48, junk='default', viewer_id='u1')['photos']
        visible = gallery(self.query, 'newest', 48, junk='default', viewer_id='u2')['photos']
        junk = gallery(self.query, 'newest', 48, junk='only')['photos']
        self.assertEqual([r['photo_id'] for r in hidden], ['c', 'a'])
        self.assertEqual([r['photo_id'] for r in visible], ['c', 'b', 'a'])
        self.assertEqual([(r['photo_id'], r['junk_reason']) for r in junk], [('b', 'screenshot')])
        self.assertEqual(visible_counts(self.query, 'default', 'u1')['total_files'], 2)
        self.assertEqual(visible_counts(self.query, 'default', 'u2')['total_files'], 3)
        self.assertEqual(years(self.query, junk='only'), [{'year': 2021, 'count': 1}])
        self.assertEqual(gallery(self.query, 'newest', 48, favorited_by='u1')['photos'][0]['photo_id'], 'b')

        search = browse(self.query, Facets(junk='default', viewer_id='u1'))
        self.assertEqual([r['photo_id'] for r in search], ['c', 'a'])
        self.assertTrue(keep(self.query, 'b'))
        self.assertTrue(keep(self.query, 'b'))
        self.assertFalse(keep(self.query, 'a'))
        self.assertEqual(gallery(self.query, 'newest', 48, junk='only')['photos'], [])
        self.assertEqual(gallery(self.query, 'newest', 48, junk='default', viewer_id='u1')['photos'][1]['photo_id'], 'b')
        self.assertEqual(counts(self.query)['total_files'], 3)

    def test_gallery_pages_by_cursor_and_sorts_including_heic(self):
        first = gallery(self.query, 'newest', 1, media='photo')
        self.assertEqual(first['photos'][0]['photo_id'], 'b')
        self.assertIsNotNone(first['next_cursor'])
        second = gallery(self.query, 'newest', 1, media='photo', cursor=first['next_cursor'])
        self.assertEqual(second['photos'][0]['photo_id'], 'a')
        self.assertIsNone(second['next_cursor'])
        self.assertEqual(gallery(self.query, 'oldest', 48, media='photo')['photos'][0]['photo_id'], 'a')

    def test_album_pages_only_include_its_members(self):
        self.db.execute('CREATE TABLE album_photos (album_id TEXT, photo_id TEXT)')
        self.db.execute("INSERT INTO album_photos VALUES ('trip', 'b')")
        page = gallery(self.query, 'newest', 96, album_id='trip')
        self.assertEqual([row['photo_id'] for row in page['photos']], ['b'])
        self.assertIsNone(page['next_cursor'])

    def test_cursor_never_repeats_or_skips_a_row(self):
        seen, cursor = [], None
        while True:
            page = gallery(self.query, 'newest', 1, media='all', cursor=cursor)
            seen += [row['photo_id'] for row in page['photos']]
            cursor = page['next_cursor']
            if not cursor:
                break
        self.assertEqual(seen, ['c', 'b', 'a'])
        self.assertEqual(len(seen), len(set(seen)))

    def test_media_filter_selects_videos_only(self):
        videos = gallery(self.query, 'newest', 48, media='video')['photos']
        self.assertEqual([row['photo_id'] for row in videos], ['c'])
        self.assertEqual(videos[0]['media_kind'], 'video')
        self.assertEqual(videos[0]['duration_seconds'], 12.5)

    def test_live_photo_motion_lists_separately_and_keeps_short_standalone_video(self):
        self.db.execute("UPDATE photos SET duration_seconds=2 WHERE id='c'")
        self.db.execute("""
            INSERT INTO photos (id, media_type, duration_seconds, live_photo_content_id, taken_at)
            VALUES ('live', 'video/quicktime', 2, '162ccaf9-dde9-40ab-9763-bece5e8f62d2', '2023-02-07')
        """)
        self.db.execute("INSERT INTO photo_copies VALUES ('live','nas','available','clip.mov',NULL)")
        videos = gallery(self.query, 'newest', 48, media='video')['photos']
        live = gallery(self.query, 'newest', 48, media='live_photo')['photos']
        self.assertEqual([row['photo_id'] for row in videos], ['c'])
        self.assertEqual([(row['photo_id'], row['media_kind']) for row in live], [('live', 'video')])
        mixed = gallery(self.query, 'newest', 2)['photos']
        self.assertEqual([(row['photo_id'], bool(row['is_live_photo'])) for row in mixed],
                         [('live', True), ('c', False)])
        filtered = gallery(self.query, 'newest', 2, include_live_photos=False)
        self.assertEqual([row['photo_id'] for row in filtered['photos']], ['c', 'b'])
        next_page = gallery(self.query, 'newest', 2, cursor=filtered['next_cursor'], include_live_photos=False)
        self.assertEqual([row['photo_id'] for row in next_page['photos']], ['a'])
        self.assertEqual([row['year'] for row in years(self.query)], [2023, 2022, 2021, 2020])
        self.assertEqual([row['year'] for row in years(self.query, include_live_photos=False)], [2022, 2021, 2020])
        self.assertEqual(counts(self.query)['videos'], 1)
        self.assertEqual(counts(self.query)['live_photos'], 1)

    def test_people_filter_requires_every_selected_person_and_still_paginates(self):
        self.db.executescript("""
            CREATE TABLE detections (id TEXT, photo_id TEXT);
            CREATE TABLE detection_clusters (detection_id TEXT, category TEXT, cluster_id TEXT);
            INSERT INTO detections VALUES ('da','a'),('db','123'),('dc','c');
            INSERT INTO detection_clusters VALUES
                ('da','people','1'),('da','people','2'),
                ('db','people','1'),('db','people','2'),
                ('dc','people','1');
        """)
        first = gallery(self.query, 'newest', 1, person_cluster_ids=['1', '2'])
        second = gallery(self.query, 'newest', 1, cursor=first['next_cursor'], person_cluster_ids=['1', '2'])
        self.assertEqual([row['photo_id'] for row in first['photos'] + second['photos']], ['b', 'a'])

    def test_all_media_returns_photos_and_videos_together(self):
        rows = gallery(self.query, 'newest', 48, media='all')['photos']
        self.assertEqual([row['photo_id'] for row in rows], ['c', 'b', 'a'])

    def test_sort_value_is_not_leaked_to_clients(self):
        for row in gallery(self.query, 'newest', 48, media='all')['photos']:
            self.assertNotIn('sort_value', row)

    def test_invalid_sort_media_and_cursor_are_rejected(self):
        with self.assertRaises(HTTPException):
            gallery(self.query, 'id; DROP TABLE photos', 48)
        with self.assertRaises(HTTPException):
            gallery(self.query, 'newest', 48, media='videos; DROP TABLE photos')
        with self.assertRaises(HTTPException):
            gallery(self.query, 'newest', 48, cursor='not-a-cursor')

    def test_years_covers_the_whole_library_not_just_a_page(self):
        # The scrubber needs the full span before anything is scrolled.
        self.assertEqual(years(self.query), [
            {"year": 2022, "count": 1}, {"year": 2021, "count": 1}, {"year": 2020, "count": 1},
        ])

    def test_years_respects_the_media_facet(self):
        self.assertEqual(years(self.query, media="video"), [{"year": 2022, "count": 1}])

    def test_a_date_range_narrows_the_gallery(self):
        rows = gallery(self.query, 'newest', 48, date_from='2021-01-01', date_to='2021-12-31')['photos']
        self.assertEqual([r["photo_id"] for r in rows], ["b"])

    def test_min_duration_selects_only_long_enough_videos(self):
        self.assertEqual(
            [r["photo_id"] for r in gallery(self.query, 'newest', 48, media='video',
                                            min_duration=10)['photos']], ["c"])
        self.assertEqual(
            gallery(self.query, 'newest', 48, media='video', min_duration=60)['photos'], [])

    def test_favourites_are_scoped_to_one_member(self):
        # Two members favourite different photos; neither sees the other's.
        self.assertEqual(
            [r["photo_id"] for r in gallery(self.query, 'newest', 48, favorited_by='u1')['photos']],
            ["b"])
        self.assertEqual(
            [r["photo_id"] for r in gallery(self.query, 'newest', 48, favorited_by='u2')['photos']],
            ["c"])

    def test_a_member_with_no_favourites_sees_an_empty_list_not_everything(self):
        self.assertEqual(gallery(self.query, 'newest', 48, favorited_by='nobody')['photos'], [])

    def test_photo_heart_status_is_private_to_the_signed_in_member(self):
        self.assertTrue(is_favorite(self.query, 'b', 'u1'))
        self.assertFalse(is_favorite(self.query, 'b', 'u2'))
        self.assertTrue(is_favorite(self.query, 'c', 'u2'))
        self.assertFalse(is_favorite(self.query, 'c', 'u1'))

    def test_favourites_combine_with_the_media_facet(self):
        self.assertEqual(
            gallery(self.query, 'newest', 48, media='video', favorited_by='u1')['photos'], [])
        self.assertEqual(
            [r["photo_id"] for r in gallery(self.query, 'newest', 48, media='video',
                                            favorited_by='u2')['photos']], ["c"])

    def test_gallery_parameterizes_every_value_for_psycopg(self):
        query = Mock(return_value=[])
        gallery(query, 'newest', 48, media='video')
        sql, params = query.call_args.args
        self.assertNotIn("'video'", sql)
        self.assertEqual(sql.count('%s'), len(params))
        self.assertEqual(params, ('video', 49))



class UndatedPhotoTests(unittest.TestCase):
    """A photo whose capture date we never recovered has no date.

    It used to inherit created_at, so every unrecovered photo claimed the day
    it was imported: they took the whole top of "newest", and the year
    scrubber grew a bucket for the current year that nothing was shot in.
    """

    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE photos (id TEXT, legacy_photo_id TEXT, media_type TEXT,
                title TEXT, original_filename TEXT, taken_at TEXT, created_at TEXT,
                media_kind TEXT GENERATED ALWAYS AS (
                    CASE WHEN media_type LIKE 'video/%' THEN 'video' ELSE 'photo' END) STORED,
                duration_seconds REAL, junk_classification TEXT, live_photo_content_id TEXT);
            CREATE TABLE photo_copies (photo_id TEXT, provider TEXT, status TEXT,
                provider_key TEXT, remote_url TEXT);
            CREATE TABLE processed_photos (photo_id TEXT);
            CREATE TABLE photo_favorites (photo_id TEXT, user_id TEXT, created_at TEXT);
            INSERT INTO photos (id,legacy_photo_id,media_type,title,original_filename,
                taken_at,created_at,duration_seconds) VALUES
                ('old',NULL,'image/jpeg','Old','old.jpg','2004-06-01','2026-09-07',NULL),
                ('new',NULL,'image/jpeg','New','new.jpg','2021-07-15','2026-09-07',NULL),
                ('none',NULL,'image/jpeg','None','none.jpg',NULL,'2026-09-07',NULL);
            INSERT INTO photo_copies VALUES
                ('old','nas','available','old/original.jpg',NULL),
                ('new','nas','available','new/original.jpg',NULL),
                ('none','nas','available','none/original.jpg',NULL);
        """)

    def tearDown(self):
        self.db.close()

    query = CatalogTests.query

    def test_an_undated_photo_sorts_last_not_first(self):
        rows = gallery(self.query, 'newest', 48)['photos']
        self.assertEqual([r["photo_id"] for r in rows], ['new', 'old', 'none'])

    def test_an_undated_photo_sorts_last_when_oldest_first_too(self):
        rows = gallery(self.query, 'oldest', 48)['photos']
        self.assertEqual([r["photo_id"] for r in rows], ['old', 'new', 'none'])

    def test_an_undated_photo_reports_no_date_rather_than_the_import_date(self):
        rows = {r["photo_id"]: r for r in gallery(self.query, 'newest', 48)['photos']}
        self.assertIsNone(rows['none']['date_taken'])
        self.assertEqual(rows['old']['date_taken'], '2004-06-01')

    def test_the_year_scrubber_lists_no_year_for_an_undated_photo(self):
        self.assertEqual(years(self.query),
                         [{"year": 2021, "count": 1}, {"year": 2004, "count": 1}])

    def test_a_date_range_does_not_match_a_photo_with_no_date(self):
        rows = gallery(self.query, 'newest', 48,
                       date_from='2004-01-01', date_to='2026-12-31')['photos']
        self.assertEqual([r["photo_id"] for r in rows], ['new', 'old'])

    def test_paging_still_reaches_the_undated_tail_exactly_once(self):
        seen, cursor = [], None
        while True:
            page = gallery(self.query, 'newest', 1, cursor=cursor)
            seen += [r["photo_id"] for r in page['photos']]
            cursor = page['next_cursor']
            if not cursor:
                break
        self.assertEqual(seen, ['new', 'old', 'none'])


class ImageIdentityTests(unittest.TestCase):
    def test_heic_preview_is_jpeg_and_preserves_original(self):
        from PIL import Image
        from pillow_heif import from_pillow
        tree = ast.parse((Path(__file__).parents[1] / 'main.py').read_text())
        function = next(n for n in tree.body if isinstance(n, ast.FunctionDef)
                        and n.name == 'get_local_photo')
        function.decorator_list = []
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            original = root / 'original.heic'
            from_pillow(Image.new('RGB', (2400, 1200), 'red')).save(original)
            before = original.read_bytes()
            def local_path(value):
                return root / 'cache' if value == '/app/data/thumbnails' else Path(value)
            provider = Mock()
            provider.resolve_local_path.return_value = original
            namespace = dict(Depends=lambda f: None, get_current_user=lambda: None, APP_REVIEW_READ_ONLY=False,
                PHOTO_STORAGE_ROOT=directory, HTTPException=HTTPException, FileResponse=FileResponse,
                Path=local_path, uuid=uuid, os=os, LocalStorageProvider=lambda _: provider,
                db_query=lambda *args: [{'provider_key': 'original.heic', 'original_filename': 'photo.heic', 'media_type': 'image/heic'}])
            # main.py targets 3.11 and annotates FastAPIRequest; future
            # annotations keep the signature from being evaluated here.
            exec(compile(ast.Module(body=[function], type_ignores=[]), '<local-route>', 'exec',
                         flags=_future_annotations.compiler_flag), namespace)
            response = namespace['get_local_photo']('stable-uuid', 'preview', {'role': 'member'})
            self.assertEqual(response.media_type, 'image/jpeg')
            with Image.open(BytesIO(response.body)) as preview:
                self.assertEqual(preview.size, (1600, 800))
            self.assertEqual(original.read_bytes(), before)

    def test_nas_uuid_uses_local_preview_without_flickr_credentials(self):
        tree = ast.parse((Path(__file__).parents[1] / 'main.py').read_text())
        function = next(n for n in tree.body if isinstance(n, ast.AsyncFunctionDef)
                        and n.name == 'proxy_photo_image')
        function.decorator_list = []
        local = Mock(return_value='local JPEG response')
        namespace = dict(Depends=lambda f: None, get_current_user=lambda: None,
            HTTPException=HTTPException, asyncio=asyncio, get_local_photo=local,
            _catalog_photo=lambda _: {'id': 'stable-uuid', 'nas_key': 'original.heic'})
        exec(compile(ast.Module(body=[function], type_ignores=[]), '<image-route>', 'exec', flags=_future_annotations.compiler_flag), namespace)
        response = asyncio.run(namespace['proxy_photo_image']('stable-uuid', 'h', {'role': 'member'}))
        self.assertEqual(response, 'local JPEG response')
        local.assert_called_once_with('stable-uuid', 'preview', {'role': 'member'}, None, 1600, 80, 'jpeg')


if __name__ == '__main__':
    unittest.main()
