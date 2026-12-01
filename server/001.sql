CREATE TABLE users(id uuid PRIMARY KEY, login text UNIQUE NOT NULL, hash text NOT NULL, disabled boolean NOT NULL DEFAULT false);
CREATE TABLE sessions(digest text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users,expires_at timestamptz NOT NULL);
CREATE TABLE organizations(id text PRIMARY KEY,name text NOT NULL);
CREATE TABLE memberships(user_id uuid REFERENCES users,org_id text REFERENCES organizations,role text NOT NULL,PRIMARY KEY(user_id,org_id));
CREATE TABLE channels(id text PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,platform text NOT NULL,external_id text, UNIQUE(org_id,platform));
CREATE UNIQUE INDEX connected_channel ON channels(platform,external_id) WHERE external_id IS NOT NULL;
CREATE TABLE materials(id uuid PRIMARY KEY,org_id text NOT NULL REFERENCES organizations,title text NOT NULL,body text NOT NULL DEFAULT '',planned_on date,revision integer NOT NULL DEFAULT 1,content jsonb NOT NULL DEFAULT '{}');
INSERT INTO organizations VALUES ('parks','ГАУ ХО «Объединение ООПТ Херсонской области»'),('ministry','Министерство природных ресурсов, экологии и рыболовства Херсонской области');
INSERT INTO channels SELECT o.id||'-'||p,o.id,p,NULL FROM organizations o CROSS JOIN unnest(ARRAY['telegram','max','vk']) p;
