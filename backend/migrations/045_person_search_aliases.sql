-- Name equivalences are private catalog data supplied by the library owner.
CREATE TABLE IF NOT EXISTS person_search_aliases (
    name_key TEXT PRIMARY KEY CHECK (name_key <> ''),
    display_name TEXT NOT NULL CHECK (btrim(display_name) <> '')
);

CREATE INDEX IF NOT EXISTS idx_person_search_aliases_display_name
    ON person_search_aliases (display_name);
