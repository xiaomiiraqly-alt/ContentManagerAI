CREATE TABLE editorial_ideas (
 id uuid PRIMARY KEY, org_id text NOT NULL REFERENCES organizations,
 title text NOT NULL, description text NOT NULL DEFAULT '', rubric text NOT NULL DEFAULT '',
 platforms text[] NOT NULL DEFAULT '{}', format text NOT NULL DEFAULT '', season text NOT NULL DEFAULT '',
 priority text NOT NULL DEFAULT '', origin text NOT NULL DEFAULT '',
 stage text NOT NULL DEFAULT 'new' CHECK(stage IN ('new','research','ready','archived')),
 revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX editorial_ideas_scope ON editorial_ideas(org_id,updated_at DESC,id);
CREATE TABLE idea_publications (
 idea_id uuid NOT NULL REFERENCES editorial_ideas, material_id uuid PRIMARY KEY REFERENCES materials ON DELETE CASCADE
);
-- Existing undated drafts remain in the old calendar bank and keep their original ids.
INSERT INTO editorial_ideas(id,org_id,title,description,rubric,platforms,format,season,priority,origin)
 SELECT id,org_id,title,body,coalesce(content->>'tag',''),
 ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(content->'platforms')='array'
 THEN content->'platforms' ELSE jsonb_build_array(coalesce(content->>'platform','telegram')) END)),
 coalesce(content->>'format',''),coalesce(content#>>'{ideaDetails,season}',''),
 coalesce(content#>>'{ideaDetails,priority}',''),coalesce(content#>>'{ideaDetails,origin}','')
 FROM materials WHERE planned_on IS NULL AND coalesce(content->>'status','draft')='draft';
INSERT INTO idea_publications SELECT i.id,i.id FROM editorial_ideas i JOIN materials m USING(id);
