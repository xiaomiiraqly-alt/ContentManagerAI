ALTER TABLE production_events ADD COLUMN proposal jsonb NOT NULL DEFAULT '{}';
CREATE TABLE intake_evidence (
 material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE, origin text NOT NULL,
 label text NOT NULL, excerpt text NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(material_id,origin)
);
CREATE TABLE organization_approval_paths (
 org_id text NOT NULL REFERENCES organizations, name text NOT NULL, steps jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 1, PRIMARY KEY(org_id,name)
);
CREATE TABLE material_approval_steps (
 material_id uuid REFERENCES materials ON DELETE CASCADE, ordinal integer NOT NULL,title text NOT NULL,
 assigned uuid NOT NULL REFERENCES users, approved_by uuid REFERENCES users, approved_at timestamptz,
 PRIMARY KEY(material_id,ordinal)
);
