CREATE TABLE channel_templates (
 org_id text NOT NULL,
 platform text NOT NULL,
 scope text NOT NULL,
 layout text NOT NULL,
 tag text NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(org_id,platform,scope),
 FOREIGN KEY(org_id,platform) REFERENCES channels(org_id,platform)
);
