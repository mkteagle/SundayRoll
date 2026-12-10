CREATE TABLE tv_device_authorizations (
    device_hash TEXT PRIMARY KEY,
    user_code_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    next_poll_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    session_id UUID REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX tv_device_authorizations_expiry ON tv_device_authorizations(expires_at);

CREATE TABLE tv_device_rate_limits (
    scope TEXT NOT NULL,
    subject TEXT NOT NULL,
    bucket TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (scope, subject, bucket)
);
CREATE INDEX tv_device_rate_limits_expiry ON tv_device_rate_limits(bucket);

-- The hosted catalog uses a scoped database role. Self-hosted installs
-- write through the table owner.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kindred_catalog_api') THEN
        GRANT SELECT, INSERT, DELETE ON tv_device_authorizations TO kindred_catalog_api;
        GRANT UPDATE (approved_user_id, next_poll_at, session_id)
            ON tv_device_authorizations TO kindred_catalog_api;
        GRANT SELECT, INSERT, DELETE ON tv_device_rate_limits TO kindred_catalog_api;
        GRANT UPDATE (attempts) ON tv_device_rate_limits TO kindred_catalog_api;
    END IF;
END $$;
