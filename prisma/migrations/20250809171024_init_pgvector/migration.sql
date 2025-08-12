-- Включаем расширение (можно держать в отдельной миграции, но так надёжнее)
CREATE EXTENSION IF NOT EXISTS vector;

-- Создаём таблицу 1:1 к Article, фиксируем размер эмбеддинга под text-embedding-3-small (1536)
CREATE TABLE IF NOT EXISTS "public"."article_embeddings" (
  "article_id" INTEGER PRIMARY KEY REFERENCES "public"."Article"("id") ON DELETE CASCADE,
  "embedding"  vector(1536) NOT NULL
);

-- HNSW-индекс по косинусной метрике
CREATE INDEX IF NOT EXISTS "article_embedding_hnsw_cosine"
ON "public"."article_embeddings"
USING hnsw ("embedding" vector_cosine_ops);