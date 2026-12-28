-- "Learn Your Repo" courses: one per repo, commit and course version.
-- Run this in the Supabase SQL editor (Project > SQL Editor > New query)
-- or with `supabase db push`.
--
-- Written and read only by the service role (Inngest functions, API routes).
-- RLS is enabled with no policies, so the anon / authenticated keys can't
-- touch it.

create table if not exists repo_courses (
  repo        text not null,          -- 'owner/repo', lowercased
  commit_sha  text not null,
  version     integer not null,       -- COURSE_VERSION in lib/course.ts
  status      text not null check (status in ('generating', 'ready', 'failed')),
  course      jsonb,                  -- set when status = 'ready'
  error       text,                   -- set when status = 'failed'
  build       jsonb,                  -- while generating: { percent, label } for the wait screen
  updated_at  timestamptz not null default now(),
  primary key (repo, commit_sha, version)
);

create index if not exists repo_courses_latest_idx on repo_courses (repo, version, updated_at desc);

alter table repo_courses enable row level security;

-- Which courses each student has opened, and how far they got.
create table if not exists user_courses (
  user_id        uuid not null references auth.users (id) on delete cascade,
  repo           text not null,          -- 'owner/repo', lowercased
  repo_name      text not null,          -- as written on GitHub, for display
  course_id      text,                   -- the course version the progress belongs to
  progress       jsonb,
  lessons_done   integer not null default 0,
  lessons_total  integer,                -- null until the course is first opened
  updated_at     timestamptz not null default now(),
  primary key (user_id, repo)
);

alter table user_courses enable row level security;

-- One row per course a student asked us to generate: the limits count these.
create table if not exists course_requests (
  id          uuid primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  repo        text not null,
  commit_sha  text not null,
  refunded    boolean not null default false,  -- the build failed: gives the free course back, still counts for the day
  created_at  timestamptz not null default now()
);

create index if not exists course_requests_user_idx on course_requests (user_id, created_at desc);
create index if not exists course_requests_day_idx on course_requests (created_at desc);

alter table course_requests enable row level security;
