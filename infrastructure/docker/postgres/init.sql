-- SpendWise PostgreSQL 18 initialization script
-- Executed automatically on first database boot by docker-compose.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
