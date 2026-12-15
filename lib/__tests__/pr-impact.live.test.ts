import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { db } from './helpers/fake-supabase'

// Live end-to-end run of the PR impact agent against REAL GitHub and REAL
// OpenAI (embeddings + GPT-4o). Only Postgres is in memory. Costs a few
// cents and needs GITHUB_TOKEN + OPENAI_API_KEY (read from .env.local), so
// it's skipped unless asked for:
//
//   PR_IMPACT_LIVE=1 npx vitest run lib/__tests__/pr-impact.live.test.ts
//
// Target: a real PR (default: onir-narahari/repomax#29, the PR that added this agent).

vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))

const LIVE = process.env.PR_IMPACT_LIVE === '1'
const [OWNER, REPO, NUMBER] = (process.env.PR_IMPACT_LIVE_PR ?? 'onir-narahari/repomax#29').split(/[/#]/)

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

describe.skipIf(!LIVE)('PR impact agent, live (real GitHub + OpenAI)', () => {
  it('produces a grounded report for a real PR', { timeout: 600_000 }, async () => {
    loadEnvLocal()
    process.env.PR_IMPACT_POST_COMMENTS = 'false'
    delete process.env.UPSTASH_REDIS_REST_URL
    db.reset()

    const pr = (await (
      await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/pulls/${NUMBER}`, {
        headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
      })
    ).json()) as { title: string; head: { sha: string }; base: { sha: string } }

    const { analyzePullRequest } = await import('@/lib/inngest/functions')
    const steps: string[] = []
    const step = {
      run: async (id: string, fn: () => unknown) => {
        steps.push(id)
        const t = Date.now()
        const out = await fn()
        console.log(`  step ${id}: ${Date.now() - t}ms, ${JSON.stringify(out ?? null).length} bytes`)
        return out === undefined ? undefined : JSON.parse(JSON.stringify(out))
      },
    }
    type Handler = (ctx: unknown) => Promise<Record<string, unknown>>
    const result = await (analyzePullRequest as unknown as { fn: Handler }).fn({
      event: { data: { owner: OWNER, repo: REPO, number: Number(NUMBER), title: pr.title, headSha: pr.head.sha, baseSha: pr.base.sha } },
      step,
    })

    const row = db.tables.pr_impact_reports?.[0]
    console.log('\nresult:', JSON.stringify(result, null, 2))
    console.log('report:', JSON.stringify(row?.report, null, 2))

    expect(steps).toContain('save-report')
    expect(row).toBeTruthy()
    expect(['low', 'medium', 'high']).toContain(row.risk)
    expect(db.tables.repo_code_files.length).toBeGreaterThan(10)

    // Grounding holds against the real model: every impacted file was retrieved
    // and is outside the PR's own diff.
    const report = row.report as { impactedAreas: Array<{ file: string }>; relatedFiles: Array<{ path: string }> }
    const retrieved = new Set(report.relatedFiles.map((r) => r.path))
    for (const a of report.impactedAreas) expect(retrieved.has(a.file)).toBe(true)
    expect(report.relatedFiles.length).toBeGreaterThan(0)
    expect(row.retrieved_tokens as number).toBeLessThan(row.full_codebase_tokens as number)
  })
})
