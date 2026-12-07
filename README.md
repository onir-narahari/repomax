# RepoMax

Turn a public GitHub repo into a **Repo Score** (6 weighted categories) and **3 resume bullets** grounded in what you actually built.

## Local development

```bash
npm install
cp .env.example .env.local
# Add your OPENAI_API_KEY to .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## How it works

**Interactive scan** (`app/api/analyze/route.ts`):

```
POST /api/analyze
  → rate limit per IP (Upstash Redis, sliding window)
  → Redis cache lookup keyed by repo + HEAD commit SHA  ── hit → return
  → gather evidence from GitHub in parallel (lib/github.ts)
  → 2× GPT-4o in parallel with forced tool-call schemas (lib/prompt.ts)
  → normalize + filter + zod-validate output (lib/repo-score.ts)
  → respond, then cache + persist in the background
```

**Push-triggered deep analysis** (`app/api/webhooks/github` → `lib/inngest/functions.ts`):

```
GitHub push webhook → verify HMAC signature → enqueue Inngest event (202)
Inngest function, each step checkpointed + retried:
  1. analyze-diff            compare before..after, categorize changes (lib/code-diff.ts)
                             → skip if nothing score-relevant changed
  2. fetch-repo-context      same evidence as the interactive scan
  3. retrieve-code-evidence  RAG: chunk source, embed, cosine top-k per category (lib/rag.ts)
  4. generate-analysis       score with retrieved code + diff as extra evidence
  5. save-results            Redis cache under the new SHA + Supabase
```

The next interactive scan of that commit is served from cache.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENAI_API_KEY` | Yes | Powers repo scoring, bullet generation and embeddings |
| `GITHUB_TOKEN` | No | GitHub PAT for higher API rate limits |
| `UPSTASH_REDIS_REST_URL` | No | Upstash Redis URL for rate limiting + result cache |
| `UPSTASH_REDIS_REST_TOKEN` | No | Upstash Redis token for rate limiting + result cache |
| `GITHUB_WEBHOOK_SECRET` | No | Enables the push webhook (`/api/webhooks/github`) |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | No | Inngest Cloud keys (not needed with `npx inngest-cli@latest dev`) |

Rate limiting and caching are disabled locally when Upstash vars are unset.

## Deploy on Vercel

### Option A — One command (automated)

**One-time setup:**

```bash
gh auth login          # GitHub (already done if gh works)
npx vercel login       # Vercel
cp .env.example .env.local   # add OPENAI_API_KEY, etc.
```

**Deploy:**

```bash
npm run deploy
```

This script will:

1. Run `npm run build` locally (fail fast)
2. Create/push the GitHub repo (`onir-narahari/repomax` by default)
3. Link the Vercel project
4. Sync env vars from `.env.local` to Vercel
5. Run a production deploy

Override repo name: `REPO_NAME=my-app npm run deploy`

### Option B — Fully automatic on every push

1. Run `npm run deploy` once (or push to GitHub manually)
2. In [Vercel](https://vercel.com/new), import the GitHub repo
3. Add env vars in Vercel (or they’re synced if you used Option A)
4. Every `git push origin main` deploys automatically — no script needed

### Option C — Manual

1. Push this repo to GitHub.
2. Import the project in [Vercel](https://vercel.com/new).
3. Set **Root Directory** to `.` (repo root).
4. Framework preset: **Next.js** (auto-detected).
5. Add environment variables from `.env.example` in Project Settings → Environment Variables.
6. Deploy.

Build command: `npm run build`  
Output: Next.js default (no custom config needed)

### Recommended production env

- `OPENAI_API_KEY` — required
- `GITHUB_TOKEN` — recommended to avoid GitHub rate limits
- `UPSTASH_REDIS_REST_*` — recommended to limit abuse (5 requests / 60s per IP)
