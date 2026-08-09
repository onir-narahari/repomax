# Daily job digest email — next steps

_Written 2026-08-09._

## What was wrong

The 8am cron was firing fine. Each **per-user worker** was dying:

```
JOB_POSTINGS_FETCH_FAILED: canceling statement due to statement timeout
```

`computeMatchesForUser` selected the whole active job pool *including the
`embedding` column* and cosined every (repo, job) pair in app code. Measured:
a `vector(1536)` serializes to ~19KB of JSON, so at ~1,270 embedded postings
each user pulled **~23MB**. The cron fans every user out concurrently, so
Postgres was asked for **~350MB in one burst** and gave up.

Live proof, from invoking the cron directly:

```json
{"usersProcessed":15,"succeeded":1,"failed":14,"emailsSent":0}
```

Failures surfaced only as per-user worker errors, which is why it looked
flaky rather than broken. It also degraded as users were added — it worked
when there were fewer of them, which is why exactly one email ever arrived.

## Status

| Piece | State |
|---|---|
| DB indexes + `match_jobs_for_repo` RPC | ✅ **Already live** — you ran the SQL |
| Code change (`matching-engine.ts`) | ⚠️ Committed to `fix-emails`, **not deployed** |
| Cron schedule → 8am CST | ⚠️ Committed, **not deployed** |
| End-to-end proof | ❌ **Not done** — needs a prod deploy |

Nothing is fixed in production yet. Tomorrow at 13:00 UTC the old code runs
and the emails fail again.

Commit: `3ed232c` on branch `fix-emails`.

---

## Steps

### 1. Push and merge

```bash
git push -u origin fix-emails
gh pr create --fill
gh pr merge --squash --admin
```

### 2. Deploy to production

Merging triggers it if the Vercel git integration is on. Otherwise:

```bash
vercel redeploy <current-prod-url>
```

Do **not** run `vercel --prod` from the repo directory — the working tree has
a lot of uncommitted `.claude/` and worktree state that would get swept into
the deploy.

### 3. Prove it works

This is the actual test. Invoke the cron and read the summary:

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" \
  https://tryrepomax.com/api/jobs/cron/match
```

| Result | Meaning |
|---|---|
| `"failed":0` and `"emailsSent">0` | Fixed |
| `"failed":14` again | Code didn't deploy, or a second cause exists |
| `"emailsSent":0` but `"failed":0` | Matching works; the **send** is the problem — check Resend |

`emailed_at` makes this safe to re-run: already-emailed users get nothing.

If it fails, get the real reason (logs age out in ~1h on Hobby, so do this
immediately):

```bash
vercel logs <prod-url> --json | grep -o "FETCH_FAILED[^\"]*"
```

### 4. Confirm tomorrow morning

The cron now runs at **14:00 UTC**. Check that an email actually arrives.

---

## Rollback

The DB changes are additive — two indexes and one new function, nothing
dropped or altered. Old code ignores them entirely. So rolling back is just:

```bash
git revert 3ed232c && git push
```

No DB rollback needed.

---

## Known caveat: the cron time drifts

Vercel crons are UTC-only with no DST awareness. `0 14 * * *` is:

- **8:00am CST** (Nov–Mar) ✅ what you asked for
- **9:00am CDT** (Mar–Nov) ← most of the year

To keep a true 8am Central year-round you'd flip between `0 14` (winter) and
`0 13` (summer) twice a year. There's no single cron expression that does it.

---

## Unrelated but open

- **Rotate the GitHub token.** The one now in production has every scope
  (`repo`, `delete_repo`, `admin:org`, `admin:enterprise`, …) and was pasted
  into a chat transcript. RepoMax only reads public repo metadata and needs
  **zero scopes** — an unauthenticated request already returns 200; the token
  exists purely to lift the rate limit from 60/hr to 5000/hr.
- **Rotate the OpenAI key** — also exposed in that transcript, and it has
  real spend attached.
- **Add alerting.** The GitHub token was dead for 10 days and this email bug
  ran for at least 2, both silently. A PostHog alert on `repo_score_failed`
  volume, or on a day with zero `repo_scored`, would have caught the first
  one the same morning.
- **`lib/github.ts:50`** maps every non-404/403/451 status to a generic
  `GITHUB_ERROR` with no log line, which is what hid the expired token.
  A distinct `GITHUB_AUTH_FAILED` on 401 plus a `console.error` would make
  the next one obvious.
