ALTER TABLE editorial_process_batches
  ADD COLUMN paused boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT editorial_process_batches_last_action_check,
  ADD CHECK(last_action IN ('cancel','retry','pause','resume'));
