import type { Metadata } from 'next'
import Link from 'next/link'
import Wordmark from '@/components/Wordmark'
import { createAdminClient } from '@/lib/supabase-admin'
import type { PrImpactReport } from '@/lib/pr-impact'

export const metadata: Metadata = {
  title: 'PR Impact — RepoMax',
  description: 'What a pull request touches beyond its own diff.',
}

export const dynamic = 'force-dynamic'

const REPO_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/

const RISK_STYLE: Record<string, string> = {
  low: 'border-dash-accent/20 bg-dash-accent/10 text-dash-accent',
  medium: 'border-amber-400/20 bg-amber-400/10 text-amber-700',
  high: 'border-red-400/20 bg-red-400/10 text-dash-error',
}

interface ReportRow {
  repo: string
  pr_number: number
  head_sha: string
  risk: string
  report: PrImpactReport
  retrieved_tokens: number
  full_codebase_tokens: number
  files_indexed: number
  created_at: string
}

type Search = Promise<{ repo?: string; pr?: string }>

export default async function PrImpactPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams
  const repo = params.repo?.trim().toLowerCase() ?? ''
  const pr = Number(params.pr)
  const hasQuery = REPO_RE.test(repo) && Number.isInteger(pr) && pr > 0

  const db = createAdminClient()
  const cols = 'repo, pr_number, head_sha, risk, report, retrieved_tokens, full_codebase_tokens, files_indexed, created_at'

  let report: ReportRow | null = null
  let recent: ReportRow[] = []
  let failed = false

  if (hasQuery) {
    const { data, error } = await db
      .from('pr_impact_reports')
      .select(cols)
      .eq('repo', repo)
      .eq('pr_number', pr)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    failed = !!error
    report = (data as ReportRow | null) ?? null
  } else {
    const q = db.from('pr_impact_reports').select(cols).order('created_at', { ascending: false }).limit(20)
    const { data, error } = REPO_RE.test(repo) ? await q.eq('repo', repo) : await q
    failed = !!error
    recent = (data as ReportRow[] | null) ?? []
  }

  return (
    <main className="min-h-dvh bg-dash-bg text-dash-text">
      <nav className="border-b border-dash-line">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-6 sm:px-8">
          <Link href="/" className="transition-opacity hover:opacity-80">
            <Wordmark className="text-lg font-bold tracking-tight sm:text-xl" />
          </Link>
          <Link href="/pr-impact" className="text-xs font-medium text-dash-muted hover:text-dash-text">
            All reports
          </Link>
        </div>
      </nav>

      <div className="mx-auto max-w-3xl px-6 py-12 sm:px-8">
        <h1 className="text-2xl font-bold tracking-[-0.02em]">PR Impact</h1>
        <p className="mt-2 text-sm text-dash-muted">
          What a pull request touches beyond its own diff: related code found in the repo&apos;s index, risk, and tests to run.
        </p>

        <form action="/pr-impact" className="mt-6 flex flex-col gap-2 sm:flex-row">
          <input
            name="repo"
            defaultValue={repo}
            placeholder="owner/repo"
            className="flex-1 rounded-lg border border-dash-line bg-dash-surface px-3 py-2 text-sm outline-none focus:border-dash-line"
          />
          <input
            name="pr"
            defaultValue={hasQuery ? String(pr) : ''}
            placeholder="PR #"
            inputMode="numeric"
            className="w-full rounded-lg border border-dash-line bg-dash-surface px-3 py-2 text-sm outline-none focus:border-dash-line sm:w-28"
          />
          <button className="rounded-lg bg-dash-accent px-4 py-2 text-sm font-semibold text-dash-bg hover:opacity-90">
            Look up
          </button>
        </form>

        {failed && <p className="mt-8 text-sm text-dash-error">Couldn&apos;t load reports. Try again in a moment.</p>}

        {hasQuery && !failed && !report && (
          <p className="mt-8 text-sm text-dash-muted">
            No report for {repo} #{pr} yet. Reports are made when a PR is opened or updated on a connected public repo.
          </p>
        )}

        {report && <ReportView row={report} />}

        {!hasQuery && !failed && (
          <section className="mt-10">
            <h2 className="text-xs font-mono uppercase tracking-[0.1em] text-dash-muted">Recent reports</h2>
            {recent.length === 0 ? (
              <p className="mt-4 text-sm text-dash-muted">No reports yet.</p>
            ) : (
              <ul className="mt-4 divide-y divide-dash-line rounded-lg border border-dash-line">
                {recent.map((r) => (
                  <li key={`${r.repo}-${r.pr_number}-${r.head_sha}`}>
                    <Link
                      href={`/pr-impact?repo=${encodeURIComponent(r.repo)}&pr=${r.pr_number}`}
                      className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-dash-hover"
                    >
                      <span className="min-w-0 truncate text-sm">
                        {r.repo} <span className="text-dash-muted">#{r.pr_number}</span>
                      </span>
                      <RiskBadge risk={r.risk} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </main>
  )
}

function RiskBadge({ risk }: { risk: string }) {
  return (
    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${RISK_STYLE[risk] ?? ''}`}>
      {risk} risk
    </span>
  )
}

function ReportView({ row }: { row: ReportRow }) {
  const r = row.report
  const saved =
    row.full_codebase_tokens > 0 ? Math.round((1 - row.retrieved_tokens / row.full_codebase_tokens) * 100) : null

  return (
    <article className="mt-10 flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <a
            href={`https://github.com/${row.repo}/pull/${row.pr_number}`}
            target="_blank"
            rel="noreferrer"
            className="text-lg font-semibold hover:underline"
          >
            {row.repo} #{row.pr_number}
          </a>
          <RiskBadge risk={row.risk} />
        </div>
        <p className="font-mono text-xs text-dash-muted">
          {row.head_sha.slice(0, 7)} · {new Date(row.created_at).toLocaleString('en-US')} · {row.files_indexed} files indexed
          {saved !== null && saved > 0 && ` · ${row.retrieved_tokens.toLocaleString('en-US')} of ${row.full_codebase_tokens.toLocaleString('en-US')} tokens sent`}
        </p>
        <p className="text-[15px] leading-relaxed text-dash-secondary">{r.summary}</p>
      </header>

      <List title="Why this risk level" items={r.riskReasons} />

      {r.impactedAreas.length > 0 && (
        <section>
          <h2 className="text-xs font-mono uppercase tracking-[0.1em] text-dash-muted">Impacted outside the diff</h2>
          <ul className="mt-3 flex flex-col gap-2">
            {r.impactedAreas.map((a, i) => (
              <li key={i} className="rounded-lg border border-dash-line px-4 py-3">
                <p className="font-mono text-sm">{a.file}</p>
                <p className="mt-1 text-sm text-dash-secondary">{a.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <List title="Suggested tests" items={r.suggestedTests} />
      <List title="Reviewer checklist" items={r.reviewerChecklist} />
    </article>
  )
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <section>
      <h2 className="text-xs font-mono uppercase tracking-[0.1em] text-dash-muted">{title}</h2>
      <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-sm text-dash-secondary">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  )
}
