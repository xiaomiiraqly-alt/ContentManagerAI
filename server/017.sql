ALTER TABLE organizations ADD COLUMN ai_token_limit bigint CHECK(ai_token_limit >= 0), ADD COLUMN budget_revision integer NOT NULL DEFAULT 0;
