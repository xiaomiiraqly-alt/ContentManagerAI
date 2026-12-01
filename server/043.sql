ALTER TABLE channel_deliveries DROP CONSTRAINT channel_deliveries_state_check;
ALTER TABLE channel_deliveries ADD CHECK(state IN ('queued','cancelled','sending','sent','unknown','manual','failed'));
ALTER TABLE channel_deliveries ADD COLUMN target text, ADD COLUMN started_at timestamptz,
  ADD COLUMN external_id text, ADD COLUMN posted_at timestamptz, ADD COLUMN detail text;
CREATE UNIQUE INDEX one_unresolved_send ON channel_deliveries(material_id,channel_id) WHERE state IN ('sending','unknown');
ALTER TABLE channel_deliveries ADD COLUMN reconciled_by uuid REFERENCES users, ADD COLUMN reconciled_at timestamptz, ADD COLUMN reconciliation_note text;
CREATE VIEW confirmed_channel_placements AS
  SELECT DISTINCT ON (material_id,revision,channel_id) material_id,revision,channel_id,confirmed_at
  FROM (
    SELECT material_id,revision,channel_id,confirmed_at,1 AS priority FROM manual_placements
    UNION ALL SELECT material_id,revision,channel_id,posted_at,0 FROM channel_deliveries WHERE state='sent'
  ) confirmations ORDER BY material_id,revision,channel_id,priority,confirmed_at;
