ALTER TABLE local_image_jobs ADD COLUMN operation text NOT NULL DEFAULT 'image-generation' CHECK(operation IN ('image-generation','video-generation'));
ALTER TABLE local_image_jobs ADD COLUMN model_used text;
