-- Approximate map locations are separate from GPS captured by a device.
CREATE TABLE IF NOT EXISTS location_countries (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180)
);

-- Approximate label points from Natural Earth Admin 0 map subunits (public domain).
INSERT INTO location_countries (code, name, latitude, longitude) VALUES
    ('do', 'Dominican Republic', 19.10, -70.65),
    ('gb-eng', 'England', 52.61, -1.40),
    ('gb-wls', 'Wales', 52.14, -3.64),
    ('ie', 'Ireland', 53.08, -7.80),
    ('ke', 'Kenya', 0.55, 37.91),
    ('ru', 'Russia', 61.59, 112.34),
    ('ug', 'Uganda', 1.97, 32.95)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS photo_country_tags (
    photo_id UUID PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    country_code TEXT NOT NULL REFERENCES location_countries(code),
    tagged_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_photo_country_tags_country
    ON photo_country_tags (country_code, photo_id);
