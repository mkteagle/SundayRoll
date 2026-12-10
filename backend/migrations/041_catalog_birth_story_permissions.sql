-- The hosted catalog uses a separate database role. Self-hosted installs
-- without that role already write through the table owner.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kindred_catalog_api') THEN
        GRANT UPDATE (birthday_month, birthday_day, birthday_year)
            ON ugreen_people_albums TO kindred_catalog_api;
        GRANT SELECT, INSERT ON person_birth_stories TO kindred_catalog_api;
        GRANT UPDATE (start_date, end_date) ON person_birth_stories TO kindred_catalog_api;
        GRANT SELECT, INSERT, DELETE ON person_birth_story_photos TO kindred_catalog_api;
    END IF;
END $$;
