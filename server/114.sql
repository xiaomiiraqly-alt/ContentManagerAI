CREATE TABLE intake_bot_routes (
 org_id text NOT NULL REFERENCES organizations, provider text NOT NULL CHECK(provider IN ('telegram','max')),
 chat_id text NOT NULL, credential text NOT NULL, enabled boolean NOT NULL, revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(org_id,provider,chat_id)
);
CREATE TABLE intake_bot_questions (
 id uuid PRIMARY KEY, material_id uuid NOT NULL REFERENCES materials, actor uuid NOT NULL REFERENCES users,
 body text NOT NULL, state text NOT NULL CHECK(state IN ('sending','sent','uncertain')), external_id text,
 reply text, answered_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intake_questions_material ON intake_bot_questions(material_id);
