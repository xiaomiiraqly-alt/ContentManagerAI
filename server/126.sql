CREATE TABLE restore_queue_reviews (
  recovery_id uuid NOT NULL REFERENCES restore_delivery_cases,
  delivery_id uuid NOT NULL REFERENCES channel_deliveries,
  outcome text CHECK(outcome IN ('absent','withhold')),
  note text, reviewed_at timestamptz, reviewed_by text,
  PRIMARY KEY(recovery_id,delivery_id)
);
