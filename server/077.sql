ALTER TABLE manual_placements
  ADD COLUMN published_at timestamptz,
  ADD COLUMN external_id text,
  ADD COLUMN publication_url text;

CREATE OR REPLACE VIEW confirmed_channel_placements AS
  SELECT DISTINCT ON (material_id,revision,channel_id) material_id,revision,channel_id,confirmed_at
  FROM (
    SELECT material_id,revision,channel_id,coalesce(published_at,confirmed_at) AS confirmed_at,1 AS priority
    FROM manual_placements
    UNION ALL
    SELECT material_id,revision,channel_id,posted_at,0 FROM channel_deliveries WHERE state='sent'
  ) confirmations
  ORDER BY material_id,revision,channel_id,priority,confirmed_at;
