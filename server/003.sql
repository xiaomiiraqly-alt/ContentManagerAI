ALTER TABLE organizations ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE channels ADD COLUMN url text;
ALTER TABLE channels ADD COLUMN revision integer NOT NULL DEFAULT 1;
