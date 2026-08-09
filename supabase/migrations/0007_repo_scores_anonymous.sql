-- repo_scores was created by hand in the Supabase dashboard and never had a
-- migration, so its `user_id not null` constraint drifted away from what the
-- code actually writes: app/api/analyze/route.ts inserts `user_id: null` for
-- anonymous scans (the overwhelming majority of traffic — the landing page
-- scores a repo without requiring an account).
--
-- The result was a silent data loss: the insert runs inside `after()`, so
-- Postgres rejected every anonymous row with
--   23502: null value in column "user_id" violates not-null constraint
-- while the user still got their score back and no error surfaced anywhere.
--
-- Anonymous scans are a real, supported state, so the column is the thing
-- that's wrong, not the insert. Guarded because repo_scores has no
-- create-table migration to depend on.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_name = 'repo_scores'
      and column_name = 'user_id'
      and is_nullable = 'NO'
  ) then
    alter table repo_scores alter column user_id drop not null;
  end if;
end $$;
