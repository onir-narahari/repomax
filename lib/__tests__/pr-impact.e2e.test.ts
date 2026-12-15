import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { db } from './helpers/fake-supabase'

// End-to-end test of the PR impact agent:
//
//   signed GitHub webhook → /api/webhooks/github → Inngest event
//   → analyze-pull-request (every step, outputs JSON round-tripped like Inngest)
//   → index the base commit → vector search → report → saved
//   → GET /api/pr-impact → /pr-impact page
//
// Everything of ours runs for real. Only the outside world is faked:
// GitHub (fetch), Postgres/pgvector (in-memory, real cosine search) and
// OpenAI (bag-of-words embeddings, so retrieval has to find the right file).

// ─── Fake OpenAI ────────────────────────────────────────────────────────────

const DIMS = 1536
function embed(text: string): number[] {
  const v = new Array(DIMS).fill(0)
  for (const word of text.toLowerCase().match(/[a-z_]{3,}/g) ?? []) {
    let h = 0
    for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) >>> 0
    v[h % DIMS] += 1
  }
  const norm = Math.hypot(...v) || 1
  return v.map((x) => x / norm)
}

const openai = vi.hoisted(() => ({
  embeddedTexts: [] as string[],
  chatRequests: [] as Array<{ messages: Array<{ role: string; content: string }> }>,
  report: null as unknown,
}))

vi.mock('openai', () => ({
  default: class {
    embeddings = {
      create: async ({ input }: { input: string[] }) => {
        openai.embeddedTexts.push(...input)
        return { data: input.map((t, index) => ({ index, embedding: embed(t) })) }
      },
    }
    chat = {
      completions: {
        create: async (req: { messages: Array<{ role: string; content: string }> }) => {
          openai.chatRequests.push(req)
          return {
            choices: [
              {
                message: {
                  tool_calls: [{ type: 'function', function: { name: 'report_pr_impact', arguments: JSON.stringify(openai.report) } }],
                },
              },
            ],
            usage: { prompt_tokens: 1234 },
          }
        },
      },
    }
  },
}))

// ─── Fake Supabase (tables + match_code_chunks) ─────────────────────────────

vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))

// ─── Fake GitHub ─────────────────────────────────────────────────────────────

const OWNER = 'Alice'
const REPO = 'Todo'
const BASE_SHA = 'b'.repeat(40)
const HEAD_SHA = 'c'.repeat(40)

const authBase = `export function login(user: string, password: string) {\n  return checkPassword(user, password)\n}\n`
const files: Record<string, string> = {
  'src/auth.ts': authBase,
  'src/session.ts': `import { login } from './auth'\n\nexport function startSession(user: string, password: string) {\n  const ok = login(user, password)\n  return ok ? createSessionToken(user) : null\n}\n`,
  'src/math.ts': `export function add(a: number, b: number) {\n  return a + b\n}\n`,
  // Two big files: 120+ chunks in one batch, to prove inserts are batched.
  // (Short lines: files over 30 KB are skipped by the indexer.)
  'src/big_one.ts': Array.from({ length: 2900 }, (_, i) => `a${i}`).join('\n'),
  'src/big_two.ts': Array.from({ length: 2900 }, (_, i) => `b${i}`).join('\n'),
}
const blobSha = (path: string) => createHmac('sha1', 'blob').update(path + files[path]).digest('hex')

const github = { requests: [] as string[], comments: [] as string[] }

function fakeGitHub(url: string, init?: RequestInit): Response {
  const path = url.replace('https://api.github.com', '')
  github.requests.push(`${init?.method ?? 'GET'} ${path}`)
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

  if (path === `/repos/${OWNER}/${REPO}/git/trees/${BASE_SHA}?recursive=1`) {
    return json({ tree: Object.keys(files).map((p) => ({ path: p, type: 'blob', sha: blobSha(p), size: files[p].length })) })
  }
  const blob = path.match(/\/git\/blobs\/([0-9a-f]+)$/)
  if (blob) {
    const p = Object.keys(files).find((f) => blobSha(f) === blob[1])
    return p ? json({ encoding: 'base64', content: Buffer.from(files[p]).toString('base64') }) : json({}, 404)
  }
  if (path === `/repos/${OWNER}/${REPO}/pulls/12/files?per_page=100&page=1`) {
    return json([
      {
        filename: 'src/auth.ts',
        status: 'modified',
        additions: 2,
        deletions: 1,
        patch: `@@ -1,3 +1,4 @@\n-export function login(user: string, password: string) {\n+export function login(user: string, password: string, otp?: string) {\n+  if (!otp) throw new Error('otp required')\n   return checkPassword(user, password)`,
      },
    ])
  }
  if (path === `/repos/${OWNER}/${REPO}/issues/12/comments` && init?.method === 'POST') {
    github.comments.push(JSON.parse(String(init.body)).body)
    return json({}, 201)
  }
  return json({ message: 'Not Found' }, 404)
}

// ─── Test ────────────────────────────────────────────────────────────────────

const SECRET = 'test-webhook-secret'

const prPayload = {
  action: 'opened',
  number: 12,
  pull_request: { title: 'Require OTP on login', draft: false, head: { sha: HEAD_SHA }, base: { sha: BASE_SHA, ref: 'main' } },
  repository: { name: REPO, owner: { login: OWNER }, private: false, default_branch: 'main' },
}

async function sendWebhook(payload: unknown, event = 'pull_request') {
  const { POST } = await import('@/app/api/webhooks/github/route')
  const body = JSON.stringify(payload)
  const sig = 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex')
  return POST(
    new NextRequest('http://localhost/api/webhooks/github', {
      method: 'POST',
      body,
      headers: { 'x-github-event': event, 'x-hub-signature-256': sig, 'x-github-delivery': 'delivery-1' },
    })
  )
}

type Handler = (ctx: { event: unknown; step: { run: (id: string, fn: () => unknown) => Promise<unknown> } }) => Promise<unknown>

async function runPrFunction(event: unknown) {
  const { analyzePullRequest } = await import('@/lib/inngest/functions')
  const steps: string[] = []
  const step = {
    // Inngest saves each step's output as JSON and replays it on later
    // invocations, so round-trip it here too: non-serializable output breaks.
    run: async (id: string, fn: () => unknown) => {
      steps.push(id)
      const out = await fn()
      return out === undefined ? undefined : JSON.parse(JSON.stringify(out))
    },
  }
  const result = await (analyzePullRequest as unknown as { fn: Handler }).fn({ event, step })
  return { result: result as Record<string, unknown>, steps }
}

describe('PR impact agent, end to end', () => {
  const env = { ...process.env }

  beforeAll(() => {
    process.env.GITHUB_WEBHOOK_SECRET = SECRET
    process.env.GITHUB_TOKEN = 'test-token'
    process.env.OPENAI_API_KEY = 'test-key'
    process.env.PR_IMPACT_POST_COMMENTS = 'true'
    process.env.NEXT_PUBLIC_SITE_URL = 'https://repomax.test'
    delete process.env.UPSTASH_REDIS_REST_URL
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => fakeGitHub(String(url), init)))
  })

  afterAll(() => {
    process.env = env
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    db.reset()
    github.requests = []
    github.comments = []
    openai.embeddedTexts = []
    openai.chatRequests = []
    openai.report = {
      summary: 'login() now requires an OTP.',
      risk: 'high',
      riskReasons: ['src/session.ts calls login() without an OTP'],
      impactedAreas: [
        { file: 'src/session.ts', reason: 'calls login(user, password) and will now throw' },
        { file: 'src/made_up.ts', reason: 'hallucinated file that retrieval never returned' },
      ],
      suggestedTests: ['startSession without OTP'],
      reviewerChecklist: ['Update startSession to pass the OTP'],
    }
  })

  it('webhook → Inngest → report saved → API → page', async () => {
    const { inngest } = await import('@/lib/inngest/client')
    const send = vi.spyOn(inngest, 'send').mockResolvedValue({ ids: ['evt'] })

    // 1. Webhook: verified, parsed, queued with the base SHA.
    const res = await sendWebhook(prPayload)
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ queued: 'pull_request' })
    expect(send).toHaveBeenCalledTimes(1)
    const queued = send.mock.calls[0][0] as { id: string; name: string; data: Record<string, unknown> }
    expect(queued.id).toBe('delivery-1')
    expect(queued.name).toBe('github/pull_request.received')
    expect(queued.data).toMatchObject({ owner: OWNER, repo: REPO, number: 12, headSha: HEAD_SHA, baseSha: BASE_SHA })

    // 2. The Inngest function, every step.
    const { result, steps } = await runPrFunction({ data: queued.data })
    expect(steps).toEqual([
      'fetch-pr-diff',
      'plan-index',
      'index-batch-0',
      'find-related-code',
      'measure-context',
      'generate-report',
      'save-report',
      'post-comment',
    ])
    expect(result.risk).toBe('high')

    // Indexed the BASE commit, never the PR head.
    expect(github.requests).toContain(`GET /repos/${OWNER}/${REPO}/git/trees/${BASE_SHA}?recursive=1`)
    expect(github.requests.some((r) => r.includes(HEAD_SHA))).toBe(false)
    const authRow = db.tables.repo_code_files.find((r) => r.path === 'src/auth.ts')
    expect(authRow?.blob_sha).toBe(blobSha('src/auth.ts'))
    expect(db.tables.repo_code_files.every((r) => r.repo === 'alice/todo')).toBe(true)

    // Writes were batched (big files → 120+ chunks in one index batch).
    expect(db.tables.repo_code_chunks.length).toBeGreaterThan(100)
    expect(db.maxInsertRows).toBeLessThanOrEqual(100)
    expect(db.maxInList).toBeLessThanOrEqual(100)

    // Retrieval: session.ts (calls login, imports ./auth) is the top related
    // file; the PR's own file is excluded.
    const report = db.tables.pr_impact_reports[0]
    const related = (report.report as { relatedFiles: Array<{ path: string; referencesChangedFile: boolean }> }).relatedFiles
    expect(related[0]).toMatchObject({ path: 'src/session.ts', referencesChangedFile: true })
    expect(related.some((r) => r.path === 'src/auth.ts')).toBe(false)

    // The LLM saw the diff and the retrieved code, not the whole repo.
    const prompt = openai.chatRequests[0].messages[1].content
    expect(prompt).toContain('otp required')
    expect(prompt).toContain('startSession')
    expect(prompt).not.toContain('a2800')

    // Saved row: grounded (hallucinated file dropped), token accounting real.
    expect(report).toMatchObject({ repo: 'alice/todo', pr_number: 12, head_sha: HEAD_SHA, risk: 'high', prompt_tokens: 1234, files_indexed: 5 })
    const areas = (report.report as { impactedAreas: Array<{ file: string }> }).impactedAreas
    expect(areas.map((a) => a.file)).toEqual(['src/session.ts'])
    expect(report.retrieved_tokens as number).toBeLessThan(report.full_codebase_tokens as number)

    // PR comment links to the report page.
    expect(github.comments).toHaveLength(1)
    expect(github.comments[0]).toContain('RepoMax PR impact: high risk')
    expect(github.comments[0]).toContain('[full report](https://repomax.test/pr-impact?repo=alice%2Ftodo&pr=12)')

    // 3. API.
    const { GET } = await import('@/app/api/pr-impact/route')
    const api = await GET(new NextRequest('http://localhost/api/pr-impact?repo=Alice/Todo&pr=12'))
    expect(api.status).toBe(200)
    expect(await api.json()).toMatchObject({ head_sha: HEAD_SHA, risk: 'high', files_indexed: 5 })
    const missing = await GET(new NextRequest('http://localhost/api/pr-impact?repo=alice/todo&pr=99'))
    expect(missing.status).toBe(404)
    const bad = await GET(new NextRequest('http://localhost/api/pr-impact?repo=nope&pr=x'))
    expect(bad.status).toBe(400)

    // 4. Page: report view and recent list.
    const { default: Page } = await import('@/app/pr-impact/page')
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ repo: 'alice/todo', pr: '12' }) }))
    expect(html).toContain('alice/todo #12')
    expect(html).toContain('high risk')
    expect(html).toContain('src/session.ts')
    expect(html).toContain('Update startSession to pass the OTP')
    expect(html).not.toContain('made_up')
    const list = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
    expect(list).toContain('/pr-impact?repo=alice%2Ftodo&amp;pr=12')
    const none = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ repo: 'alice/todo', pr: '99' }) }))
    expect(none).toContain('No report for alice/todo #99 yet')
  })

  it('re-running on a new PR commit re-embeds nothing that is already indexed', async () => {
    await runPrFunction({ data: { owner: OWNER, repo: REPO, number: 12, title: 't', headSha: HEAD_SHA, baseSha: BASE_SHA } })
    const firstEmbeds = openai.embeddedTexts.length

    openai.embeddedTexts = []
    const { steps } = await runPrFunction({ data: { owner: OWNER, repo: REPO, number: 12, title: 't', headSha: 'd'.repeat(40), baseSha: BASE_SHA } })
    expect(firstEmbeds).toBeGreaterThan(100)
    expect(steps).not.toContain('index-batch-0')
    expect(openai.embeddedTexts).toHaveLength(1) // only the PR diff query
    expect(db.tables.pr_impact_reports).toHaveLength(2) // one per head commit
  })

  it('webhook ignores PRs it should not analyze', async () => {
    const { inngest } = await import('@/lib/inngest/client')
    const send = vi.spyOn(inngest, 'send').mockResolvedValue({ ids: ['evt'] })
    send.mockClear()

    const draft = await sendWebhook({ ...prPayload, pull_request: { ...prPayload.pull_request, draft: true } })
    expect(await draft.json()).toEqual({ ignored: 'draft PR' })
    const otherBase = await sendWebhook({ ...prPayload, pull_request: { ...prPayload.pull_request, base: { sha: BASE_SHA, ref: 'dev' } } })
    expect(await otherBase.json()).toEqual({ ignored: 'not targeting default branch' })
    const closed = await sendWebhook({ ...prPayload, action: 'closed' })
    expect(await closed.json()).toEqual({ ignored: 'action closed' })
    expect(send).not.toHaveBeenCalled()

    const { POST } = await import('@/app/api/webhooks/github/route')
    const forged = await POST(
      new NextRequest('http://localhost/api/webhooks/github', {
        method: 'POST',
        body: JSON.stringify(prPayload),
        headers: { 'x-github-event': 'pull_request', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
      })
    )
    expect(forged.status).toBe(401)
  })

  it('skips docs-only PRs without indexing or calling the LLM', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/pulls/12/files')) {
        return new Response(JSON.stringify([{ filename: 'logo.png', status: 'added', additions: 0, deletions: 0 }]))
      }
      return fakeGitHub(String(url), init)
    }))
    const { result, steps } = await runPrFunction({ data: { owner: OWNER, repo: REPO, number: 12, title: 't', headSha: HEAD_SHA, baseSha: BASE_SHA } })
    expect(result).toEqual({ skipped: true, reason: 'no code changes' })
    expect(steps).toEqual(['fetch-pr-diff'])
    expect(openai.chatRequests).toHaveLength(0)
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => fakeGitHub(String(url), init)))
  })
})
