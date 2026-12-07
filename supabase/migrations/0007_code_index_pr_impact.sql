-- Code index for RAG (pgvector) + PR impact reports.
-- Run this in the Supabase SQL editor (Project > SQL Editor > New query)
-- or with `supabase db push`.
--
-- All three tables are written and read only by the service role (Inngest
-- functions, API routes). RLS is enabled with no policies, so the anon /
-- authenticated keys can't touch them.

create extension if not exists vector;

-- One row per indexed source file. `blob_sha` is git's content hash for the
-- file: if it hasn't changed since the last index, the file's chunks are
-- still valid and we skip re-embedding it. That makes re-indexing after a
-- push proportional to what changed, not to repo size.
create table if not exists repo_code_files (
  repo        text not null,          -- 'owner/repo', lowercased
  path        text not null,
  blob_sha    text not null,
  char_count  integer not null,       -- used to estimate full-codebase token cost
  indexed_at  timestamptz not null default now(),
  primary key (repo, path)
);

alter table repo_code_files enable row level security;

-- Line-window chunks of each file with their embedding (text-embedding-3-small).
create table if not exists repo_code_chunks (
  id          bigint generated always as identity primary key,
  repo        text not null,
  path        text not null,
  start_line  integer not null,
  end_line    integer not null,
  content     text not null,
  embedding   vector(1536) not null
);

-- Every query is scoped to one repo, so a btree on (repo, path) narrows the
-- search to a few thousand rows and the similarity sort is exact. An HNSW
-- index would be approximate and interacts badly with the `repo =` filter
-- (it can return fewer than k rows); worth adding only if single repos grow
-- past ~100k chunks.
create index if not exists repo_code_chunks_repo_path_idx on repo_code_chunks (repo, path);

alter table repo_code_chunks enable row level security;

-- Vector similarity search: the k chunks in `p_repo` closest to `p_query`
-- by cosine distance (`<=>`), optionally excluding some paths (e.g. the
-- files a PR itself changed, so results are *other* files it may affect).
create or replace function match_code_chunks(
  p_repo text,
  p_query vector(1536),
  p_count integer default 5,
  p_exclude text[] default '{}'
)
returns table (path text, start_line integer, end_line integer, content text, similarity double precision)
language sql stable
as $$
  select c.path, c.start_line, c.end_line, c.content, 1 - (c.embedding <=> p_query) as similarity
  from repo_code_chunks c
  where c.repo = p_repo
    and not (c.path = any (p_exclude))
  order by c.embedding <=> p_query
  limit p_count
$$;

-- One report per (repo, PR, head commit). Token columns record how much
-- context retrieval sent vs. what sending the whole indexed codebase would
-- have cost — the measured basis for the token-reduction number.
create table if not exists pr_impact_reports (
  id                    uuid primary key default gen_random_uuid(),
  repo                  text not null,
  pr_number             integer not null,
  head_sha              text not null,
  risk                  text not null check (risk in ('low', 'medium', 'high')),
  report                jsonb not null,
  retrieved_tokens      integer not null,
  full_codebase_tokens  integer not null,
  prompt_tokens         integer,         -- actual, from the OpenAI usage field
  files_indexed         integer not null,
  created_at            timestamptz not null default now(),
  unique (repo, pr_number, head_sha)
);

create index if not exists pr_impact_reports_repo_pr_idx on pr_impact_reports (repo, pr_number, created_at desc);

alter table pr_impact_reports enable row level security;
