CREATE TABLE IF NOT EXISTS ugreen_category_photos (
    source_key TEXT NOT NULL,
    source_label TEXT NOT NULL,
    photo_id UUID NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    PRIMARY KEY (source_label, photo_id)
);

CREATE INDEX IF NOT EXISTS idx_ugreen_category_photos_photo
    ON ugreen_category_photos (photo_id);
