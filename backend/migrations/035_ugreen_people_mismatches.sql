-- An album can disappear between UGREEN syncs. Keep the correction for its ID.
CREATE TABLE IF NOT EXISTS ugreen_people_mismatches (
    album_id UUID NOT NULL,
    photo_id UUID NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    PRIMARY KEY (album_id, photo_id)
);

CREATE INDEX IF NOT EXISTS idx_ugreen_people_mismatches_photo
    ON ugreen_people_mismatches (photo_id);
