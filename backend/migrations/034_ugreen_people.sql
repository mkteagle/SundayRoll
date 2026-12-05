CREATE TABLE IF NOT EXISTS ugreen_people_albums (
    album_id UUID PRIMARY KEY,
    source_key TEXT NOT NULL,
    display_name TEXT,
    photo_count BIGINT NOT NULL CHECK (photo_count > 0),
    cover_photo_id UUID REFERENCES photos(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_ugreen_people_albums_count
    ON ugreen_people_albums (photo_count DESC, album_id DESC);
CREATE INDEX IF NOT EXISTS idx_ugreen_people_albums_named
    ON ugreen_people_albums (photo_count DESC, album_id DESC) WHERE display_name IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ugreen_people_albums_cover
    ON ugreen_people_albums (cover_photo_id);

CREATE TABLE IF NOT EXISTS ugreen_people_photos (
    album_id UUID NOT NULL REFERENCES ugreen_people_albums(album_id) ON DELETE CASCADE,
    photo_id UUID NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    PRIMARY KEY (album_id, photo_id)
);

CREATE INDEX IF NOT EXISTS idx_ugreen_people_photos_photo
    ON ugreen_people_photos (photo_id);
