-- Apple Live Photo motion retains its video MIME type for playback.
-- Store the embedded pairing identifier without rewriting the catalog.
SET LOCAL lock_timeout = '2s';
ALTER TABLE photos ADD COLUMN IF NOT EXISTS live_photo_content_id UUID;
