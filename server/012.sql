CREATE TABLE publication_archive (
 id uuid PRIMARY KEY,
 channel_id text NOT NULL REFERENCES channels,
 external_id text NOT NULL,
 source_url text NOT NULL,
 original_text text NOT NULL,
 published_at timestamptz NOT NULL,
 imported_by uuid NOT NULL REFERENCES users,
 imported_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(channel_id,external_id)
);
CREATE INDEX publication_archive_dates ON publication_archive(channel_id,published_at DESC);
