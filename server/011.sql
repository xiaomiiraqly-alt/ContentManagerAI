CREATE TABLE ai_editorial_rules (
 org_id text NOT NULL REFERENCES organizations,
 revision integer NOT NULL CHECK(revision>0),
 rule_text text NOT NULL,
 approved_by uuid NOT NULL REFERENCES users,
 approved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id,revision)
);
ALTER TABLE ai_operations ADD COLUMN rules_revision integer,
 ADD FOREIGN KEY(org_id,rules_revision) REFERENCES ai_editorial_rules(org_id,revision);
