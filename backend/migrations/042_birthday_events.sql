-- Person IDs are stable across People imports, including temporary disappearances.
CREATE TABLE birthday_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id uuid NOT NULL,
    event_date date NOT NULL,
    title text CHECK (length(btrim(title)) BETWEEN 1 AND 160),
    UNIQUE (person_id, event_date)
);

CREATE INDEX birthday_events_date_idx ON birthday_events (event_date DESC, id DESC);

CREATE TABLE birthday_event_photos (
    event_id uuid NOT NULL REFERENCES birthday_events(id) ON DELETE CASCADE,
    photo_id uuid NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, photo_id)
);

CREATE INDEX birthday_event_photos_photo_idx ON birthday_event_photos (photo_id);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kindred_catalog_api') THEN
        GRANT SELECT, INSERT, DELETE ON birthday_events, birthday_event_photos TO kindred_catalog_api;
        GRANT UPDATE (person_id, event_date, title) ON birthday_events TO kindred_catalog_api;
    END IF;
END $$;
