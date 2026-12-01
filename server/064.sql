CREATE TABLE free_ai_providers (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  name text NOT NULL,
  kind text NOT NULL,
  base_url text NOT NULL,
  local boolean NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  free_confirmed boolean NOT NULL DEFAULT false,
  key_alias text NOT NULL DEFAULT '' CHECK(key_alias='' OR key_alias ~ '^[A-Z][A-Z0-9_]{0,39}$'),
  request_limit integer NOT NULL CHECK(request_limit BETWEEN 0 AND 1000000000),
  window_seconds integer NOT NULL CHECK(window_seconds BETWEEN 1 AND 31536000),
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES users,
  last_reserved_at timestamptz,
  cooldown_until timestamptz,
  UNIQUE(org_id,kind,base_url,key_alias)
);
CREATE TABLE free_ai_routes (
  provider_id uuid NOT NULL REFERENCES free_ai_providers ON DELETE CASCADE,
  operation text NOT NULL,
  model text NOT NULL,
  priority integer NOT NULL CHECK(priority BETWEEN 0 AND 10000),
  allow_external boolean NOT NULL DEFAULT false,
  free_confirmed boolean NOT NULL DEFAULT false,
  PRIMARY KEY(provider_id,operation,model)
);
CREATE TABLE free_ai_reservations (
  id uuid PRIMARY KEY,
  provider_id uuid NOT NULL REFERENCES free_ai_providers,
  provider_revision integer NOT NULL,
  actor_id uuid NOT NULL REFERENCES users,
  operation text NOT NULL,
  model text NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX free_ai_recent_reservations ON free_ai_reservations(provider_id,reserved_at DESC);
