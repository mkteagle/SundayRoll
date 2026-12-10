CREATE TABLE pet_profiles (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE pet_profile_photos (
    pet_id uuid NOT NULL REFERENCES pet_profiles(id) ON DELETE CASCADE,
    photo_id uuid NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    PRIMARY KEY (pet_id, photo_id)
);

CREATE INDEX pet_profile_photos_photo_idx ON pet_profile_photos (photo_id);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kindred_catalog_api') THEN
        GRANT SELECT, INSERT ON pet_profiles TO kindred_catalog_api;
        GRANT UPDATE (name) ON pet_profiles TO kindred_catalog_api;
        GRANT SELECT, INSERT, DELETE ON pet_profile_photos TO kindred_catalog_api;
    END IF;
END $$;
