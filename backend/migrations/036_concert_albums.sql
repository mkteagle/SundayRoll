ALTER TABLE albums
    ADD COLUMN IF NOT EXISTS concert_date DATE,
    ADD COLUMN IF NOT EXISTS concert_artists TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS concert_venue TEXT,
    ADD COLUMN IF NOT EXISTS concert_setlist_url TEXT,
    ADD COLUMN IF NOT EXISTS concert_setlist JSONB;
