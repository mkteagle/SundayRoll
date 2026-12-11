-- The hosted catalog can edit names and hide unnamed people. Other imported
-- album fields remain under the importer role.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kindred_catalog_api') THEN
        GRANT UPDATE (display_name, display_name_edited, hidden_from_unnamed)
            ON ugreen_people_albums TO kindred_catalog_api;
    END IF;
END $$;
