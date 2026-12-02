ALTER TABLE autonomous_plan_rules DROP CONSTRAINT autonomous_plan_rules_action_check;
ALTER TABLE autonomous_plan_rules ADD CHECK(action IN ('observe','schedule-drafts','event-drafts','feed-drafts'));
ALTER TABLE feed_candidates ADD COLUMN research_after timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN research_detail text, ADD COLUMN research_lease uuid;
CREATE INDEX feed_candidate_research_due ON feed_candidates(research_after,id) WHERE decision='pending';
