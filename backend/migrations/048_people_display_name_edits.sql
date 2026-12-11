ALTER TABLE ugreen_people_albums
    ADD COLUMN IF NOT EXISTS display_name_edited BOOLEAN NOT NULL DEFAULT FALSE;
