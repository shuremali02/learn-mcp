-- 0011: a vector index on the policy passages, for when a company grows.
--
-- HNSW is a map of which embeddings are near which. It finds close neighbours
-- without measuring every row, but it is approximate, and it makes writes
-- slower and takes more room than the table itself. vector_cosine_ops matches
-- the <=> in the search; with another operator it would never be used.
--
-- Today Postgres doesn't use it. Measured with EXPLAIN: with 15 rules per
-- company it reads the rows, and with 20 companies of 500 passages it still
-- picks the company's rows by key and measures all of them, which is exact and
-- took under 2 ms. It starts to matter at many thousands of passages in ONE
-- company. It is built now because building it on a big table is slow.
--
-- Products have no index: a catalog is small enough to measure every time.
CREATE INDEX policy_passages_embedding ON policy_passages USING hnsw (embedding vector_cosine_ops);

-- The index holds every company's passages. Without this setting a search
-- takes the nearest 40 of ALL companies and then drops the other companies',
-- so it could come back short, with no error. With it, pgvector keeps looking
-- until enough rows pass the filter. Set on the Worker's role, so no query
-- can forget it. (The first statement loads pgvector, which owns the setting.)
DO $$ BEGIN PERFORM '[1]'::vector <=> '[1]'::vector; END $$;
ALTER ROLE stockroom_app SET hnsw.iterative_scan = 'strict_order';
