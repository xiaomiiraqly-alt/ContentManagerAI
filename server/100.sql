ALTER TABLE publication_archive ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}';
ALTER TABLE knowledge_documents
  ADD COLUMN shared_with text[] NOT NULL DEFAULT '{}',
  ADD COLUMN valid_until date,
  ADD COLUMN document_state text NOT NULL DEFAULT 'current' CHECK(document_state IN ('current','archived')),
  ADD COLUMN source_note text NOT NULL DEFAULT '',
  ADD COLUMN policy_revision integer NOT NULL DEFAULT 0;
CREATE TABLE editorial_reference_entries (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  kind text NOT NULL,
  name text NOT NULL,
  information text NOT NULL,
  source_url text NOT NULL,
  checked_on date NOT NULL,
  valid_until date,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE(org_id,kind,name)
);
ALTER TABLE free_ai_providers ADD COLUMN model_options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE free_ai_reservations ADD COLUMN completed_at timestamptz;
ALTER TABLE asset_transcripts ADD COLUMN engine_key text;
ALTER TABLE asset_ocr ADD COLUMN engine_key text;
ALTER TABLE asset_recognition_jobs ADD COLUMN engine_key text;
