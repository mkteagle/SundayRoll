ALTER TABLE ugreen_people_albums
    ADD COLUMN IF NOT EXISTS hidden_from_unnamed BOOLEAN NOT NULL DEFAULT FALSE;
