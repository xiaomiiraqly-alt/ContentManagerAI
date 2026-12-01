CREATE TABLE local_model_routes(org_id text NOT NULL REFERENCES organizations, action text NOT NULL, model text NOT NULL, revision integer NOT NULL DEFAULT 1, PRIMARY KEY(org_id,action));
