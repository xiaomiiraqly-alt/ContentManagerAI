ALTER TABLE asset_transcripts ADD COLUMN segments jsonb NOT NULL DEFAULT '[]';
ALTER TABLE video_exports ADD COLUMN actor_id uuid REFERENCES users(id);
ALTER TABLE video_exports ADD COLUMN options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE video_exports ADD COLUMN output_asset_id uuid REFERENCES assets(id);
ALTER TABLE video_exports DROP CONSTRAINT video_exports_asset_id_kind_start_ms_end_ms_key;
CREATE UNIQUE INDEX video_exports_options ON video_exports(asset_id,kind,start_ms,end_ms,md5(options::text));
