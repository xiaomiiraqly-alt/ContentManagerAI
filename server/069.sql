CREATE TABLE asset_photo_variants (
 id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES assets,
 source_hash text NOT NULL,
 settings jsonb NOT NULL,
 renderer_version integer NOT NULL,
 format text NOT NULL,
 mime text NOT NULL,
 name text NOT NULL,
 width integer NOT NULL,
 height integer NOT NULL,
 output_hash text NOT NULL,
 content bytea NOT NULL,
 UNIQUE(source_id,source_hash,settings,renderer_version)
);
CREATE TABLE asset_photo_variant_attachments (
 variant_id uuid NOT NULL REFERENCES asset_photo_variants,
 channel text NOT NULL,
 asset_id uuid NOT NULL UNIQUE REFERENCES assets,
 source_rights_revision integer,
 PRIMARY KEY(variant_id,channel)
);
