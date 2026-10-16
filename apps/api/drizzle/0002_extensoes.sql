-- Trigram matching for the global search (ILIKE '%term%' served by GIN indexes).
-- pg_trgm is a trusted extension: the database owner can create it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
