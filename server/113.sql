ALTER TABLE free_ai_reservations ADD COLUMN reserved_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE knowledge_documents ADD COLUMN source_date date;
