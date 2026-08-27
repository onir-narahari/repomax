# Interview Prep — plan (replaces job matching)

## Decision

Fully kill the job-matching feature and replace it with **Interview Prep**: tailored,
per-project interview questions generated from real repo evidence — not a generic
question bank, not resume-text-only like ResuMax/GPTInterviewer/Resumly (researched;
none of them read the actual project code, only resume text ± a job description).

No role-targeting in v1. One grounded question set per repo, generated in the
existing repo-score LLM call — not a separate call, not a separate pipeline.

## Job matching — kill list (not yet done)

Full footprint identified, removal not yet executed:

- **Routes:** `app/api/jobs/*` (candidate-repos, refresh, matches, profile,
  repo-overrides, cron/match, cron/match-user)
- **Lib:** `lib/job-matching.ts`, `lib/matching-engine.ts`, `lib/job-postings.ts`,
  `lib/batch.ts`, `lib/job-digest-email.ts`, job exports in `lib/profile-build.ts`
- **Components:** `JobsOnboardingConfirm.tsx`, job sections in
  `HomePageSections.tsx`, `LandingHero.tsx`, `OutputCard.tsx`, `RepoScoreCardGhost.tsx`
- **Profile page:** `app/profile/page.tsx` — surgical cleanup, not deletion
- **DB:** 6 migrations (`0001_job_matching.sql` → `0006_email_prefs.sql`) — new
  migration needed to drop the tables, don't delete old migration files
- **Infra:** both cron entries in `vercel.json`, job-related env vars in
  `.env.example`
- **Types:** `JobPosting`, `JobMatch` in `types/index.ts`
- **Docs:** `docs/kanban-job-matching-revamp.md`, `job-matching-loop` skill becomes
  dead reference

Note: other active sessions in this repo (`repomax-b2`, `repomax-80`) appear to
already be mid-way through this removal — `LandingHero.tsx` copy and
`app/profile/page.tsx` were already modified, `JobsOnboardingConfirm.tsx` already
deleted, as of this session. Confirm status with those sessions before duplicating
or committing over that work.

## Interview Prep — backend (implemented on `backPrep`, commit `e4f3173`)

Extends the existing `generate_score` tool call in `lib/prompt.ts` — same call that
already produces `total/label/summary/categories/strengths/weaknesses/fixes/missingProof`
from repo context (README, file tree, dependencies, commit messages) already fetched
once. No second LLM call, no second GitHub fetch, no DB migration (the full result
object is already stored as-is in the `repo_scores.result` jsonb column).

**New field:** `interviewQuestions` — exactly 3 items, each:
- `question` — short, direct, phrased like a real interviewer ("Tell me about...",
  "Why did you...", "Walk me through...")
- `groundedIn` — the exact file, dependency, or README line the question is pulled from
- `whatToCover` — one sentence on what a strong answer touches, real specifics only,
  no invented metrics/users/outcomes (same discipline as the resume bullet rules)

**Angle mix enforced in the prompt:** one decision-defense (why this stack/approach,
only if evidenced), one hardest-part/failure question, one depth-probe tied to a
specific claim or file. Each question must only be answerable by someone who actually
built the repo.

**Files changed:** `lib/prompt.ts` (prompt section + tool schema + required array +
carry-through in `generateScore()` + `max_tokens` 1800→2100), `lib/schema.ts`
(`InterviewQuestionSchema` on `RepoScoreWithProofSchema`), `types/index.ts`
(`InterviewQuestion` type on `RepoScore`).

**QA:** ran live against a realistic synthetic repo (JWT auth, WebSocket + Redis
real-time sync, Drizzle/Postgres, Vitest suite). Got 3 correctly-angled, grounded
questions with no generic filler and no fabricated metrics. Full existing test suite
(129 tests) still passes, typecheck clean, lint clean on touched files.

## Not done yet

- UI surface for `interviewQuestions` — nothing renders it yet (out of scope for the
  backend pass; profile/home is mid-flux from the job-matching removal anyway)
- Job-matching removal itself (see kill list above)
- Open question, still undecided: does the existing "Claims vs Evidence" block in
  `RepoScoreCard.tsx` (built on `missingProof`) get folded into the interview-prep
  surface, or stay separate as a scoring signal?
