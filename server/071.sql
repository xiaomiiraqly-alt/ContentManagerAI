CREATE TABLE knowledge_documents (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  initial_asset_id uuid NOT NULL REFERENCES assets,
  title text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  UNIQUE (org_id, initial_asset_id)
);

CREATE TABLE knowledge_versions (
  document_id uuid NOT NULL REFERENCES knowledge_documents ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  asset_id uuid NOT NULL REFERENCES assets,
  source_hash text NOT NULL,
  page_count integer NOT NULL CHECK (page_count BETWEEN 1 AND 500),
  indexed_by uuid NOT NULL REFERENCES users,
  indexed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision)
);

CREATE TABLE knowledge_chunks (
  document_id uuid NOT NULL,
  revision integer NOT NULL,
  page integer NOT NULL CHECK (page > 0),
  part integer NOT NULL CHECK (part > 0),
  body text NOT NULL,
  body_hash text NOT NULL,
  search_terms tsvector GENERATED ALWAYS AS (to_tsvector('russian'::regconfig,body)) STORED,
  PRIMARY KEY (document_id, revision, page, part),
  FOREIGN KEY (document_id, revision) REFERENCES knowledge_versions ON DELETE CASCADE
);
CREATE INDEX knowledge_full_text ON knowledge_chunks USING gin(search_terms);
CREATE INDEX knowledge_chunk_hash ON knowledge_chunks(body_hash);

CREATE TABLE knowledge_embeddings (
  org_id text NOT NULL REFERENCES organizations,
  actor_id uuid NOT NULL REFERENCES users,
  provider_id uuid NOT NULL REFERENCES free_ai_providers ON DELETE CASCADE,
  provider_revision integer NOT NULL,
  model text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('query','passage')),
  input_hash text NOT NULL,
  embedding real[] NOT NULL CHECK (array_ndims(embedding)=1 AND cardinality(embedding)=384),
  PRIMARY KEY (org_id, actor_id, provider_id, provider_revision, model, purpose, input_hash)
);
