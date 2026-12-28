import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { db } from './helpers/fake-supabase'

// Live run of the course generator against REAL GitHub and REAL OpenAI.
// Only Postgres is in memory. Costs real money and needs GITHUB_TOKEN +
// OPENAI_API_KEY (read from .env.local), so it's skipped unless asked for:
//
//   COURSE_LIVE=owner/repo COURSE_OUT=/tmp/course.json npx vitest run lib/__tests__/course.live.test.ts

vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))

const [OWNER, REPO] = (process.env.COURSE_LIVE ?? '').split('/')

function loadEnvLocal() {
  try {
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local: rely on the environment
  }
}

describe.skipIf(!REPO)('course generator, live (real GitHub + OpenAI)', () => {
  it('generates a complete course', { timeout: 1_200_000 }, async () => {
    loadEnvLocal()
    db.reset()
    const { fetchHeadSha } = await import('@/lib/github')
    const { generateCourse } = await import('@/lib/inngest/generate-course')
    // Count tokens, to know what one course costs.
    const { default: OpenAI } = await import('openai')
    type Usage = { input_tokens: number; output_tokens: number; input_tokens_details: { cached_tokens: number; cache_write_tokens?: number } }
    const DOLLARS: Record<string, number[]> = { 'gpt-6.1-terra': [1, 0.05, 1.25, 5], 'gpt-6-luna': [0.1, 0.01, 0.125, 0.5] } // per million: new, reused, saved, written
    const tokens = { calls: 0, input: 0, reused: 0, saved: 0, output: 0, dollars: 0 }
    const create = OpenAI.Responses.prototype.create as (...args: unknown[]) => Promise<AsyncIterable<{ type: string; response?: { usage?: Usage } }>>
    vi.spyOn(OpenAI.Responses.prototype, 'create').mockImplementation(async function (this: unknown, ...args: unknown[]) {
      const res = await create.apply(this, args)
      const price = DOLLARS[(args[0] as { model: string }).model] ?? [0, 0, 0, 0]
      tokens.calls++
      return (async function* () {
        for await (const event of res) {
          const u = event.response?.usage
          if (u) {
            const reused = u.input_tokens_details.cached_tokens
            const saved = u.input_tokens_details.cache_write_tokens ?? 0
            tokens.input += u.input_tokens
            tokens.reused += reused
            tokens.saved += saved
            tokens.output += u.output_tokens
            tokens.dollars += ((u.input_tokens - reused - saved) * price[0] + reused * price[1] + saved * price[2] + u.output_tokens * price[3]) / 1e6
          }
          yield event
        }
      })()
    } as never)
    const sha = await fetchHeadSha(OWNER, REPO)
    expect(sha).toBeTruthy()

    console.log(`model: ${process.env.COURSE_MODEL || 'default'}`)
    const step = {
      run: async (id: string, fn: () => unknown) => {
        const t = Date.now()
        // Same as production: a step that throws is retried twice.
        for (let attempt = 0; ; attempt++) {
          try {
            const out = await fn()
            const errors = (out as { errors?: string[] } | undefined)?.errors
            console.log(`${id}: ${((Date.now() - t) / 1000).toFixed(1)}s${errors?.length ? `\n  - ${errors.join('\n  - ')}` : ''}`)
            return out === undefined ? undefined : JSON.parse(JSON.stringify(out))
          } catch (err) {
            console.log(`${id}: attempt ${attempt + 1} threw ${err instanceof Error ? `${err.name} ${err.message}`.slice(0, 300) : err}`)
            if (attempt === 2 || (err instanceof Error && err.name === 'NonRetriableError')) throw err
            await new Promise((r) => setTimeout(r, 20_000))
          }
        }
      },
    }
    type Handler = (ctx: unknown) => Promise<Record<string, unknown>>
    const result = await (generateCourse as unknown as { fn: Handler }).fn({ event: { data: { owner: OWNER, repo: REPO, sha } }, step })
    console.log(result, tokens)

    const row = db.tables.repo_courses[0]
    expect(row.status).toBe('ready')
    if (process.env.COURSE_OUT) writeFileSync(process.env.COURSE_OUT, JSON.stringify(row.course, null, 2))
  })
})
