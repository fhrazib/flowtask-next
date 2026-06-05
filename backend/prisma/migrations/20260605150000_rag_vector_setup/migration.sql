-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Change embedding column from text to vector(1024)
ALTER TABLE "task_embeddings" 
  ALTER COLUMN "embedding" SET DATA TYPE vector(1024) 
  USING embedding::vector(1024);
