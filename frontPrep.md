# Interview Prep — frontend swap

Replaces the **job-matching** surfaces in the frontend with an **Interview Prep**
feature of the same shape. Frontend only — the job-matching API routes, crons, and
email infra are left in place (dormant) for a later cleanup pass.

Content comes from data the repo scan already returns — no new fetch:

| Source (in preference order) | Field |
|---|---|
| 1. Grounded behavioral questions | `repoScore.interviewQuestions[]` — `{ question, groundedIn, whatToCover }` (added on `backPrep`) |
| 2. Per-claim probes | `repoScore.missingProof.claims[].interviewNote` + `.status` (`missing` → "can't prove yet") |
| 3. Fallback | `repoScore.weaknesses[]` → "be ready to explain …" |
| Section summary line | `repoScore.missingProof.readinessNote` |

---

## Changes

### `components/HomePageSections.tsx`
Landing section **"Daily job matching"** → **"Interview prep"**. Same layout, grid,
and `#EC4899` accent. `ProofStats` (same file) untouched.
- Label `Interview prep`; h2 `Know what they'll ask about your project.`
- Bullets: "Turns your repo scan into the questions an interviewer will actually
  ask" / "Flags the claims you can't back up yet — before someone else does"
- CTA `Get your prep`
- `TodaysMatchCard` → `InterviewPrepCard`: "Likely questions / From your scan" +
  3 sample questions with repo tag and a "Can't prove yet" flag.

### `components/LandingHero.tsx`
Subhead: "…plus 3 matched jobs in your inbox every day at noon." →
"…plus the questions an interviewer will ask about your project."

### `app/profile/page.tsx`
- `View` type: `'jobs'` → `'prep'`.
- Nav item **My Job Postings** (`Briefcase`) → **Interview Prep** (`MessagesSquare`),
  badge = number of scored repos with prep.
- Home teaser `ApplyJobsSection` → `InterviewPrepSection`: real question previews
  when the user has scans, blurred teaser otherwise.
- Whole `view === 'jobs'` block (~180 lines: onboarding confirm, "emailed daily at
  8AM" banner, matches grid, refresh button, edit-projects, all error/empty/loading
  states) → `view === 'prep'` block: per-repo sections (repo name + readiness line +
  `InterviewQuestionCard` grid) plus a "score a repo" empty state.
- Removed: `JobMatchCard`, `matchFitTier`, `jobsHeaderCopy`, types `RepoJobMatch` /
  `RepoMatchGroup` / `RepoFetchStatus`; state `jobMatchGroups`, `jobMatchesError`,
  `jobMatchesRefreshing`, `jobsProfile`, `jobsProfileError`, `jobsConfirmMode`; the
  3 job-related effects + `fetchJobMatches` + confirm-screen handlers; unused
  imports `useCallback`, `Mail`, `RefreshCw`, `Briefcase`.
- New: `buildInterviewPrep()` helper (pure, client-side over `repoHistories`),
  `PrepQuestion` / `PrepGroup` types, `InterviewQuestionCard`, `prepHeaderCopy`,
  `InterviewPrepSection`.
- PostHog: `jobs_teaser_view_matches_clicked` → `interview_prep_teaser_clicked`;
  dropped `job_match_apply_clicked`, `jobs_edit_projects_clicked`.

### `components/JobsOnboardingConfirm.tsx`
Deleted — only consumer was the profile jobs tab.

---

## Not touched (deliberately)
- `app/api/jobs/*`, `app/api/email/unsubscribe`, `vercel.json` crons — dormant, no
  frontend references left. Rip out in a follow-up.
- `lib/prompt.ts`, `lib/schema.ts`, `types/index.ts` — the `interviewQuestions`
  backend addition lives on `backPrep`; this branch builds on it.

## Verification
- `npm run typecheck` — clean
- `npm run test` — 129 pass (the 1 failing `qa-interview-questions.temp.test.ts` is
  a live-LLM test from `backPrep`, unrelated)
- `npm run lint` — no new errors (pre-existing failures on `main` unchanged)
- Local run: `GET /` 200, landing section renders correctly (screenshot verified);
  `GET /profile` 307 → auth redirect (log in with GitHub to see the Prep tab)
