-- platform remains the stable local edition key, including historical short keys.
ALTER TABLE channels ADD COLUMN network text GENERATED ALWAYS AS (split_part(platform,'~',1)) STORED;
CREATE INDEX channels_network_org ON channels(network,org_id);
DROP INDEX connected_channel;
CREATE UNIQUE INDEX connected_channel ON channels(network,external_id) WHERE external_id IS NOT NULL;
