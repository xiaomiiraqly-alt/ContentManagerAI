ALTER TABLE materials
  ADD COLUMN archive_source_id uuid REFERENCES publication_archive(id),
  ADD COLUMN archive_plan_date date,
  ADD CHECK ((archive_source_id IS NULL) = (archive_plan_date IS NULL)),
  ADD UNIQUE(archive_source_id,archive_plan_date);
