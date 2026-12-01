CREATE VIEW interagency_release_windows AS
  SELECT t.target_material_id,t.source_org,t.source_revision,t.interval_minutes,t.platforms,t.mode,
    (SELECT min(p.confirmed_at) FROM confirmed_channel_placements p
      WHERE p.material_id=t.source_material_id AND p.revision=t.source_revision)
      + t.interval_minutes * interval '1 minute' AS release_at
  FROM interagency_transfers t
  WHERE t.status='accepted' AND t.target_material_id IS NOT NULL;
