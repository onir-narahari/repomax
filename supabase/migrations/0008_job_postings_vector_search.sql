-- Move job retrieval into Postgres.
--
-- computeMatchesForUser used to select the whole active pool *including the
-- embedding column* and cosine every (repo, job) pair in app code. Measured
-- on 2026-08-09: a vector(1536) serializes to ~19KB of JSON, so at ~1,270
-- embedded postings each user pulled ~23MB. The 8am cron fans every user out
-- concurrently, so Postgres was asked to serialize ~350MB in one burst and
-- answered `canceling statement due to statement timeout` — 14 of 15 users
-- silently received no digest, with the failure swallowed as a per-user
-- worker error.
--
-- pgvector already existed (0004) but nothing used it for search. These
-- indexes plus the RPC let Postgres do the distance math and return only
-- each repo's nearest rows, with no embeddings crossing the wire.

-- Cosine ANN index backing the `<=>` ordering below.
create index if not exists job_postings_embedding_hnsw
  on job_postings using hnsw (embedding vector_cosine_ops);

-- Supports the recency + liveness predicate. job_postings_active_idx (0001)
-- only covers is_active, so posted_at was filtered by scan.
create index if not exists job_postings_active_posted_idx
  on job_postings (posted_at desc)
  where is_active and embedding is not null;

-- Returns the `match_limit` postings nearest to one repo's embedding.
-- Callers pass RPC_CANDIDATES_PER_REPO (2x RETRIEVE_TOP_N) so the grad-only
-- re-filter in app code can drop rows without starving the selection step.
create or replace function match_jobs_for_repo(
  query_embedding vector(1536),
  cutoff timestamptz,
  match_limit int
)
returns table (
  id uuid, title text, company text, location text,
  tech_tags text[], posted_at timestamptz, similarity float
)
language sql stable
as $$
  select j.id, j.title, j.company, j.location, j.tech_tags, j.posted_at,
         1 - (j.embedding <=> query_embedding) as similarity
  from job_postings j
  where j.is_active
    and j.embedding is not null
    and j.posted_at >= cutoff
  order by j.embedding <=> query_embedding
  limit match_limit;
$$;
