CREATE TABLE style_proposals (
 id uuid PRIMARY KEY,
 archive_id uuid NOT NULL REFERENCES publication_archive,
 rule_text text NOT NULL,
 proposed_by uuid NOT NULL REFERENCES users,
 proposed_at timestamptz NOT NULL DEFAULT now(),
 decision text CHECK(decision IN ('approved','rejected')),
 decided_by uuid REFERENCES users,
 decided_at timestamptz,
 rule_revision integer
);
CREATE INDEX style_proposals_source ON style_proposals(archive_id,proposed_at DESC);
