ALTER TABLE channel_deliveries ADD COLUMN message_ids jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(message_ids)='array');
