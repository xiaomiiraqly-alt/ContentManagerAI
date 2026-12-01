CREATE TABLE account_links (
  id uuid PRIMARY KEY,
  digest text UNIQUE NOT NULL,
  org_id text NOT NULL REFERENCES organizations,
  issuer uuid NOT NULL REFERENCES users,
  login text NOT NULL,
  role text CHECK(role IN ('editor','approver')),
  target uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK ((role IS NULL) = (target IS NOT NULL))
);
CREATE INDEX account_links_organization ON account_links(org_id,created_at DESC);
CREATE TABLE security_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id text NOT NULL,
  actor uuid REFERENCES users ON DELETE SET NULL,
  org_id text REFERENCES organizations ON DELETE SET NULL,
  action text NOT NULL,
  resource text,
  http_status integer NOT NULL
);
CREATE INDEX security_events_organization ON security_events(org_id,id DESC);
CREATE INDEX security_events_time ON security_events(happened_at);
