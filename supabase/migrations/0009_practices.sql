-- "Test me": spoken practice interviews on a repo, three questions each.
-- Run this in the Supabase SQL editor (Project > SQL Editor > New query)
-- or with `supabase db push`.
--
-- Written and read only by the service role (API routes). RLS is enabled with
-- no policies, so the anon / authenticated keys can't touch it. Recordings are
-- never stored, only what was said.

create table if not exists practices (
  id              uuid primary key,
  user_id         uuid not null references auth.users (id) on delete cascade,
  repo            text not null,              -- 'owner/repo', lowercased
  repo_name       text not null,              -- as written on GitHub, for display
  status          text not null check (status in ('writing', 'ready', 'grading', 'graded', 'failed')),
  questions       jsonb,                      -- with the points a good answer makes; hidden until graded
  evidence        jsonb,                      -- path -> code the questions are about, for the grader
  keywords        jsonb,                      -- package names, so speech-to-text spells them right
  answer_1        text,                       -- null = not answered yet, '' = skipped
  answer_2        text,
  answer_3        text,
  transcriptions  integer not null default 0, -- recordings turned into text; capped, each one costs money
  grade           jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists practices_user_idx on practices (user_id, created_at desc);
create index if not exists practices_day_idx on practices (created_at desc);

alter table practices enable row level security;
