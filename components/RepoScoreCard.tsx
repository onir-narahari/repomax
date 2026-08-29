'use client'

import posthog from 'posthog-js'
import { useState } from 'react'
import { Check, ChevronDown, RotateCw } from 'lucide-react'
import type { RepoScore, CategoryScore } from '@/types'

interface Props {
  score: RepoScore
  repoUrl?: string
  onRescore?: () => void
  /** Rendered as the third column of the top row (e.g. a "Score another repo" list). */
  aside?: React.ReactNode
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

function scoreColor(total: number) {
  if (total >= 90) return { text: 'text-emerald-400', ring: '#34D399', badge: 'bg-emerald-400/10 text-emerald-400 border-emerald-400/20' }
  if (total >= 80) return { text: 'text-blue-400', ring: '#60A5FA', badge: 'bg-blue-400/10 text-blue-400 border-blue-400/20' }
  if (total >= 70) return { text: 'text-amber-400', ring: '#FBBF24', badge: 'bg-amber-400/10 text-amber-400 border-amber-400/20' }
  if (total >= 60) return { text: 'text-orange-400', ring: '#FB923C', badge: 'bg-orange-400/10 text-orange-400 border-orange-400/20' }
  return { text: 'text-red-400', ring: '#F87171', badge: 'bg-red-400/10 text-red-400 border-red-400/20' }
}

function catColor(score: number, max: number) {
  const pct = score / max
  if (pct >= 0.9) return 'bg-emerald-400'
  if (pct >= 0.75) return 'bg-blue-400'
  if (pct >= 0.55) return 'bg-amber-400'
  if (pct >= 0.4) return 'bg-orange-400'
  return 'bg-red-400'
}

function categoryPct(cat: CategoryScore) {
  return Math.min(cat.score, cat.max) / cat.max
}

// ─── Score ring ──────────────────────────────────────────────────────────────

function ScoreRing({ total, color }: { total: number; color: string }) {
  const size = 176
  const stroke = 12
  const r = (size - stroke) / 2
  const circ = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, total))
  const offset = circ * (1 - clamped / 100)

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#1A2235" strokeWidth={stroke} />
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
        <span className="mt-1 text-xs font-medium text-[#687386]">/ 100</span>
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
        <span className="truncate text-sm text-[#9AA3B5]">{label}</span>
        <span className="shrink-0 text-xs font-medium tabular-nums text-[#F5F3EA]">
          {displayScore}/{cat.max}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1A2235]">
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

// ─── Main ────────────────────────────────────────────────────────────────────

const fixChecksKey = (repoUrl?: string) => `repomax:fixchecks:${repoUrl ?? ''}`

export default function RepoScoreCard({ score, repoUrl, onRescore, aside }: Props) {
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
          {displayUrl && (
            <p className="mb-4 max-w-full truncate font-mono text-xs text-[#687386] lg:text-left">{displayUrl}</p>
          )}
          <ScoreRing total={score.total} color={colors.ring} />
          <span
            className={`mt-5 inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${colors.badge}`}
          >
            {score.label}
          </span>
        </div>

        {/* Category breakdown */}
        <section>
          <h3 className="mb-4 text-xs font-semibold uppercase tracking-[0.16em] text-[#687386]">
            Category breakdown
          </h3>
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
      <div className="mt-14 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
      {hasFixes && (
        <section>
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#687386]">
              Fix these first
            </h3>
            <span
              className={`text-xs font-medium tabular-nums transition ${
                checkedCount > 0 ? 'text-[#7AA7FF]' : 'text-[#3D4A60]'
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
                          ? 'border-[#7AA7FF] bg-[#7AA7FF] text-[#070A12]'
                          : 'border-[#334155] text-transparent group-hover:border-[#4B5A73]'
                      }`}
                    >
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium leading-snug transition ${
                          isChecked ? 'text-[#687386] line-through' : 'text-[#F5F3EA]'
                        }`}
                      >
                        {issue}
                      </p>
                      {fix && (
                        <p
                          className={`mt-1.5 text-xs leading-relaxed transition ${
                            isChecked ? 'text-[#3D4A60] line-through' : 'text-[#687386]'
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
            <p className="mt-5 text-sm font-medium text-[#7AA7FF]">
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
              className="mt-4 flex items-center gap-1 text-xs font-medium text-[#7AA7FF] transition hover:text-[#9BB8FF]"
            >
              {showAllFixes ? 'Show fewer' : `See ${score.weaknesses.length - 3} more`}
              <ChevronDown className={`h-3.5 w-3.5 transition ${showAllFixes ? 'rotate-180' : ''}`} />
            </button>
          )}
        </section>
      )}

      {/* Rescore CTA */}
      {onRescore && (
        <div className={`rounded-2xl border border-[#242B3A] bg-[#0D111C] px-5 py-6 text-center ${hasFixes ? 'lg:col-start-2' : ''}`}>
          <p className="text-sm font-medium text-[#F5F3EA]">Made changes to your repo?</p>
          <p className="mt-1 text-xs text-[#687386]">Push your fixes, then run it again to see your new score.</p>
          <button
            type="button"
            onClick={() => {
              posthog.capture('repo_rescore_clicked', { repo_url: repoUrl })
              onRescore()
            }}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#F5F3EA] px-5 py-2.5 text-sm font-semibold text-[#070A12] transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7AA7FF]/25"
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
