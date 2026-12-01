ALTER TABLE delivery_rubric_policies DROP CONSTRAINT delivery_rubric_policies_action_check;
ALTER TABLE delivery_rubric_policies ADD CHECK(action IN ('review','skip','send','reschedule'));
ALTER TABLE delivery_rubric_policies ADD COLUMN reschedule_minutes integer NOT NULL DEFAULT 60 CHECK(reschedule_minutes BETWEEN 1 AND 10080);
ALTER TABLE channel_deliveries DROP CONSTRAINT channel_deliveries_overdue_action_check;
ALTER TABLE channel_deliveries ADD CHECK(overdue_action IN ('review','skip','send','reschedule'));
ALTER TABLE channel_deliveries ADD COLUMN reschedule_minutes integer NOT NULL DEFAULT 60 CHECK(reschedule_minutes BETWEEN 1 AND 10080);
ALTER TABLE publication_archive ALTER COLUMN imported_by DROP NOT NULL, ALTER COLUMN source_url DROP NOT NULL;
CREATE TABLE telegram_channel_updates (
  channel_id text NOT NULL REFERENCES channels, update_id bigint NOT NULL, message_id bigint NOT NULL,
  kind text NOT NULL, occurred_at timestamptz NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(channel_id,update_id)
);
CREATE INDEX telegram_updates_by_message ON telegram_channel_updates(channel_id,message_id,occurred_at DESC,update_id DESC);
CREATE TABLE archive_media_assets (
  archive_id uuid NOT NULL REFERENCES publication_archive ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES assets ON DELETE RESTRICT,
  PRIMARY KEY(archive_id,asset_id)
);
CREATE TABLE delivery_api_responses (
 delivery_id uuid REFERENCES channel_deliveries ON DELETE CASCADE,
 ordinal bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(), method text NOT NULL,
 http_status integer, receipt jsonb NOT NULL
);
ALTER TABLE channel_access_checks ADD COLUMN permissions jsonb NOT NULL DEFAULT '{}';
