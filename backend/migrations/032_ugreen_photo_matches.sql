CREATE TABLE IF NOT EXISTS ugreen_photo_matches (
    ugreen_photo_id BIGINT PRIMARY KEY,
    photo_id UUID NOT NULL UNIQUE REFERENCES photos(id) ON DELETE CASCADE,
    matched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
