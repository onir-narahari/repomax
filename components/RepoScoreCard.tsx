'use client'

import posthog from 'posthog-js'
import { useState } from 'react'
import { Check, ChevronDown, RotateCw } from 'lucide-react'
import { focusRing, sectionTitle } from '@/components/dashboard-styles'
import type { RepoScore, CategoryScore } from '@/types'

interface Props {
  score: RepoScore
  repoUrl?: string
  onRescore?: () => void
  /** Rendered as the third column of the top row (e.g. a "Score another repo" list). */
  aside?: React.ReactNode
  /** On the dashboard, where the page around the card already names the repo. */
  dashboard?: boolean
}

const c = {
  text: 'text-dash-text',
  category: 'text-dash-secondary',
  track: 'var(--color-dash-line)',
  heading: sectionTitle,
  hint: 'text-dash-muted',
  fixSize: 'text-[13px]',
  fixText: 'text-dash-secondary',
  fixDone: 'text-dash-muted',
  doneText: 'text-dash-muted',
  counterOn: 'text-dash-secondary',
  counterOff: 'text-dash-secondary',
  boxOn: 'border-dash-text bg-dash-text text-dash-bg',
  boxOff: 'border-dash-muted text-transparent group-hover:border-dash-text',
  link: `min-h-11 rounded text-dash-secondary hover:text-dash-text ${focusRing}`,
  note: 'text-dash-text',
}

const CATEGORY_SHORT: Record<string, string> = {
  first_impression_clarity: 'First impression',
  runnable_setup_dx: 'Setup & DX',
  technical_depth_system_design: 'Technical depth',
  proof_of_shipping: 'Proof of shipping',
  testing_reliability_quality: 'Quality signals',
  documentation_depth: 'Documentation',
}

const CATEGORY_FULL: Record<string, string> = {
  first_impression_clarity: 'First-Impression Clarity',
  runnable_setup_dx: 'Setup & Developer Experience',
  technical_depth_system_design: 'Technical Depth & System Design',
  proof_of_shipping: 'Proof of Shipping',
  testing_reliability_quality: 'Quality Signals',
  documentation_depth: 'Documentation Depth',
}

const CATEGORY_ORDER = [
  'first_impression_clarity',
  'runnable_setup_dx',
  'technical_depth_system_design',
  'proof_of_shipping',
  'testing_reliability_quality',
  'documentation_depth',
] as const

/** The one score-to-colour scale, also used by the dashboard's lists. Rings and bars are a shade brighter than text. */
export function scoreColor(total: number) {
  if (total >= 90) return { text: 'text-emerald-700', ring: 'var(--color-emerald-600)', badge: 'bg-emerald-400/10 text-emerald-700 border-emerald-400/20' }
  if (total >= 80) return { text: 'text-blue-700', ring: 'var(--color-blue-600)', badge: 'bg-blue-400/10 text-blue-700 border-blue-400/20' }
  if (total >= 70) return { text: 'text-amber-700', ring: 'var(--color-amber-600)', badge: 'bg-amber-400/10 text-amber-700 border-amber-400/20' }
  if (total >= 60) return { text: 'text-orange-700', ring: 'var(--color-orange-600)', badge: 'bg-orange-400/10 text-orange-700 border-orange-400/20' }
  return { text: 'text-dash-error', ring: 'var(--color-red-600)', badge: 'bg-red-400/10 text-dash-error border-red-400/20' }
}

function catColor(score: number, max: number) {
  const pct = score / max
  if (pct >= 0.9) return 'bg-emerald-600'
  if (pct >= 0.75) return 'bg-blue-600'
  if (pct >= 0.55) return 'bg-amber-600'
  if (pct >= 0.4) return 'bg-orange-600'
  return 'bg-red-600'
}

function categoryPct(cat: CategoryScore) {
  return Math.min(cat.score, cat.max) / cat.max
}

// ─── Score ring ──────────────────────────────────────────────────────────────

export function ScoreRing({ total, color, track, hint }: { total: number; color: string; track: string; hint: string }) {
  const size = 176
  const stroke = 12
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, total))
  const offset = circ * (1 - clamped / 100)

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 900ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`text-[3.25rem] font-bold tabular-nums leading-none tracking-tight ${scoreColor(total).text}`}>
          {total}
        </span>
        <span className={`mt-1 text-xs font-medium ${hint}`}>/ 100</span>
      </div>
    </div>
  )
}

// ─── Category bar ────────────────────────────────────────────────────────────

function CategoryRow({ label, fullLabel, cat }: { label: string; fullLabel: string; cat: CategoryScore }) {
  const displayScore = Math.min(cat.score, cat.max)
  const pct = Math.min(100, Math.round((displayScore / cat.max) * 100))
  const barClass = catColor(displayScore, cat.max)
  return (
    <div className="space-y-1.5" title={`${fullLabel}: ${cat.reason}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`truncate text-sm ${c.category}`}>{label}</span>
        <span className={`shrink-0 text-xs font-medium tabular-nums ${c.text}`}>
          {displayScore}/{cat.max}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: c.track }}>
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

// ─── Main ────────────────────────────────────────────────────────────────────

const fixChecksKey = (repoUrl?: string) => `repomax:fixchecks:${repoUrl ?? ''}`

export default function RepoScoreCard({ score, repoUrl, onRescore, aside, dashboard = false }: Props) {
  const Heading = dashboard ? 'h2' : 'h3'
  const [showAllFixes, setShowAllFixes] = useState(false)
  const [checkedFixes, setCheckedFixes] = useState<Set<number>>(() => {
    if (typeof window === 'undefined') return new Set()
    try {
      const raw = window.localStorage.getItem(fixChecksKey(repoUrl))
      return raw ? new Set<number>(JSON.parse(raw)) : new Set()
    } catch {
      return new Set()
    }
  })

  const toggleFix = (i: number) => {
    setCheckedFixes((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else {
        next.add(i)
        posthog.capture('fix_checked', { repo_url: repoUrl, fix_index: i })
      }
      try {
        window.localStorage.setItem(fixChecksKey(repoUrl), JSON.stringify([...next]))
      } catch {}
      return next
    })
  }

  const colors = scoreColor(score.total)
  const categories = score.categories as unknown as Record<string, CategoryScore>
  const displayUrl = repoUrl?.replace('https://github.com/', '') ?? null

  const sortedByWorst = [...CATEGORY_ORDER].sort(
    (a, b) => categoryPct(categories[a]) - categoryPct(categories[b])
  )

  const hasFixes = score.weaknesses.length > 0
  const totalFixes = score.weaknesses.length
  const visibleFixCount = showAllFixes ? totalFixes : Math.min(3, totalFixes)
  const hasMoreFixes = totalFixes > 3
  const checkedCount = [...checkedFixes].filter((i) => i < totalFixes).length
  const allChecked = totalFixes > 0 && checkedCount === totalFixes

  return (
    <div className="w-full">
      {/* Top row: score · categories · aside */}
      <div
        className={`grid grid-cols-1 gap-x-14 gap-y-10 lg:items-start ${
          aside ? 'lg:grid-cols-[13rem_minmax(0,1fr)_19rem]' : 'lg:grid-cols-[13rem_minmax(0,1fr)]'
        }`}
      >
        {/* Score */}
        <div className="flex flex-col items-center text-center">
          {displayUrl && !dashboard && (
            <p className="mb-4 max-w-full truncate font-mono text-xs text-dash-muted lg:text-left">{displayUrl}</p>
          )}
          <ScoreRing total={score.total} color={colors.ring} track={c.track} hint={c.hint} />
          <span
            className={`mt-5 inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${colors.badge}`}
          >
            {score.label}
          </span>
        </div>

        {/* Category breakdown */}
        <section>
          <Heading className={`mb-4 ${c.heading}`}>
            Category breakdown
          </Heading>
          <div className="space-y-4">
            {sortedByWorst.map((key) => {
              const cat = categories[key]
              if (!cat) return null
              return (
                <CategoryRow
                  key={key}
                  label={CATEGORY_SHORT[key]}
                  fullLabel={CATEGORY_FULL[key]}
                  cat={cat}
                />
              )
            })}
          </div>
        </section>

        {/* Aside (Score another repo) */}
        {aside && <div className="lg:pt-0">{aside}</div>}
      </div>

      {/* Fix these first · Rescore */}
      <div className={`mt-14 grid grid-cols-1 gap-x-12 gap-y-10 lg:items-start ${dashboard && !onRescore ? '' : 'lg:grid-cols-[minmax(0,1fr)_19rem]'}`}>
      {hasFixes && (
        <section>
          <div className="mb-4 flex items-center justify-between gap-3">
            <Heading className={c.heading}>
              Fix these first
            </Heading>
            <span
              className={`text-xs font-medium tabular-nums transition ${
                checkedCount > 0 ? c.counterOn : c.counterOff
              }`}
            >
              {checkedCount}/{totalFixes} done
            </span>
          </div>
          <ol className="space-y-4">
            {score.weaknesses.slice(0, visibleFixCount).map((issue, i) => {
              const fix = score.fixes[i]
              const isChecked = checkedFixes.has(i)
              return (
                <li key={i}>
                  <button
                    type="button"
                    aria-pressed={isChecked}
                    onClick={() => toggleFix(i)}
                    className="group flex w-full gap-3.5 rounded-lg py-1 text-left"
                  >
                    <span
                      className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition ${
                        isChecked
                          ? c.boxOn
                          : c.boxOff
                      }`}
                    >
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium leading-snug transition ${
                          isChecked ? `${c.doneText} line-through` : c.text
                        }`}
                      >
                        {issue}
                      </p>
                      {fix && (
                        <p
                          className={`mt-1.5 leading-relaxed transition ${c.fixSize} ${
                            isChecked ? `${c.fixDone} line-through` : c.fixText
                          }`}
                        >
                          {fix}
                        </p>
                      )}
                    </div>
                  </button>
                </li>
              )
            })}
          </ol>
          {allChecked && (
            <p className={`mt-5 text-sm font-medium ${c.note}`}>
              Nice — all checked off. Re-score your repo to see the new number.
            </p>
          )}
          {hasMoreFixes && (
            <button
              type="button"
              onClick={() => {
                const next = !showAllFixes
                if (next) posthog.capture('fixes_expanded', { repo_url: repoUrl, total_fixes: score.weaknesses.length })
                setShowAllFixes(next)
              }}
              className={`mt-4 flex items-center gap-1 text-xs font-medium transition ${c.link}`}
            >
              {showAllFixes ? 'Show fewer' : `See ${score.weaknesses.length - 3} more`}
              <ChevronDown className={`h-3.5 w-3.5 transition ${showAllFixes ? 'rotate-180' : ''}`} />
            </button>
          )}
        </section>
      )}

      {/* Rescore CTA */}
      {onRescore && (
        <div className={`rounded-2xl border border-dash-line bg-dash-surface px-5 py-6 text-center ${hasFixes ? 'lg:col-start-2' : ''}`}>
          <p className="text-sm font-medium text-dash-text">Made changes to your repo?</p>
          <p className="mt-1 text-xs text-dash-muted">Push your fixes, then run it again to see your new score.</p>
          <button
            type="button"
            onClick={() => {
              posthog.capture('repo_rescore_clicked', { repo_url: repoUrl })
              onRescore()
            }}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-dash-accent px-5 py-2.5 text-sm font-semibold text-dash-bg transition hover:bg-dash-accent-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-dash-accent/25"
          >
            <RotateCw className="h-3.5 w-3.5" />
            Re-score this repo
          </button>
        </div>
      )}
      </div>
    </div>
  )
}
