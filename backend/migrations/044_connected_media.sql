CREATE TABLE connected_media_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id TEXT NOT NULL CHECK (client_id IN ('family-vault', 'mellow')),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    album_id UUID NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    media_secret TEXT NOT NULL,
    access_hash TEXT NOT NULL UNIQUE,
    access_expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX connected_media_grants_user ON connected_media_grants(user_id, created_at DESC);
CREATE INDEX connected_media_grants_expiry ON connected_media_grants(expires_at);

CREATE TABLE connected_media_refresh (
    token_hash TEXT PRIMARY KEY,
    grant_id UUID NOT NULL REFERENCES connected_media_grants(id) ON DELETE CASCADE,
    used_at TIMESTAMPTZ
);

CREATE TABLE connected_media_exchanges (
    proof_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL CHECK (client_id IN ('family-vault', 'mellow')),
    redirect_uri TEXT,
    challenge TEXT,
    user_code_hash TEXT UNIQUE,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    album_id UUID REFERENCES albums(id) ON DELETE CASCADE,
    next_poll_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX connected_media_exchanges_expiry ON connected_media_exchanges(expires_at);
