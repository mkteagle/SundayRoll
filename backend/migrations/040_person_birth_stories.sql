-- Imported People albums can disappear during a source sync. Keep the curated
-- story under its stable person ID so it survives a later reimport.
CREATE TABLE person_birth_stories (
    person_id uuid PRIMARY KEY,
    start_date date NOT NULL,
    end_date date NOT NULL,
    CHECK (start_date <= end_date)
);

CREATE TABLE person_birth_story_photos (
    person_id uuid NOT NULL REFERENCES person_birth_stories(person_id) ON DELETE CASCADE,
    photo_id uuid NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    PRIMARY KEY (person_id, photo_id)
);

CREATE INDEX person_birth_story_photos_photo_idx ON person_birth_story_photos (photo_id);
