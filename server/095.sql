-- Production uses pgvector. Development installations without the extension retain exact scoring.
DO $migration$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_available_extensions WHERE name='vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    ALTER TABLE knowledge_embeddings ADD COLUMN native_embedding vector(384)
      GENERATED ALWAYS AS (embedding::vector(384)) STORED;
    EXECUTE 'CREATE VIEW knowledge_search_vectors AS SELECT org_id,actor_id,provider_id,provider_revision,model,purpose,input_hash,native_embedding AS embedding FROM knowledge_embeddings';
    EXECUTE 'CREATE FUNCTION knowledge_inner_product(vector,vector) RETURNS double precision LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS ''SELECT -($1 <#> $2)''';
  ELSE
    CREATE VIEW knowledge_search_vectors AS SELECT org_id,actor_id,provider_id,provider_revision,model,purpose,input_hash,embedding FROM knowledge_embeddings;
    CREATE FUNCTION knowledge_inner_product(real[],real[]) RETURNS double precision LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
      AS 'SELECT sum(x::double precision*y::double precision) FROM unnest($1,$2) dim(x,y)';
  END IF;
END
$migration$;
