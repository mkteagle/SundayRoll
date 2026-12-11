-- Existing previews and off-site receipts remain valid. Queue new work from
-- the transaction that registers a source or marks its preview ready.
CREATE TABLE IF NOT EXISTS nas_photo_r2_jobs (
    photo_id uuid PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    due_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nas_photo_r2_jobs_due ON nas_photo_r2_jobs (due_at, photo_id);

CREATE TABLE IF NOT EXISTS nas_photo_flickr_jobs (
    photo_id uuid PRIMARY KEY REFERENCES photos(id) ON DELETE CASCADE,
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    due_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_nas_photo_flickr_jobs_due ON nas_photo_flickr_jobs (due_at, photo_id);

CREATE OR REPLACE FUNCTION enqueue_nas_photo_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' OR (NEW.mtime_ns, NEW.byte_size) IS DISTINCT FROM (OLD.mtime_ns, OLD.byte_size) THEN
        INSERT INTO nas_photo_flickr_jobs (photo_id) VALUES (NEW.photo_id)
        ON CONFLICT (photo_id) DO UPDATE SET version = EXCLUDED.version, due_at = EXCLUDED.due_at;
    END IF;
    IF NEW.preview_ready_at IS NOT NULL AND
        (TG_OP = 'INSERT' OR NEW.preview_ready_at IS DISTINCT FROM OLD.preview_ready_at) THEN
        INSERT INTO nas_photo_r2_jobs (photo_id) VALUES (NEW.photo_id)
        ON CONFLICT (photo_id) DO UPDATE SET version = EXCLUDED.version, due_at = EXCLUDED.due_at, attempts = 0;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS nas_photo_work ON nas_source_files;
CREATE TRIGGER nas_photo_work AFTER INSERT OR UPDATE OF mtime_ns, byte_size, preview_ready_at
    ON nas_source_files FOR EACH ROW EXECUTE FUNCTION enqueue_nas_photo_work();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kindred_r2_catalog_writer') THEN
        GRANT SELECT, UPDATE (due_at, attempts), DELETE ON nas_photo_r2_jobs TO kindred_r2_catalog_writer;
    END IF;
END;
$$;
