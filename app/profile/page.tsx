'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import posthog from 'posthog-js'
import { Home, Clock, ArrowLeft, ArrowRight, ExternalLink, Plus, Menu, Briefcase, X, RefreshCw, Mail, Gauge, GraduationCap } from 'lucide-react'
import { createClient } from '@/lib/supabase'
import { repoUrlToSlug } from '@/lib/repo-url'
import Wordmark from '@/components/Wordmark'
import ProfileButton from '@/components/ProfileButton'
import HomeStart from '@/components/HomeStart'
import RowsSkeleton from '@/components/RowsSkeleton'
import { scoreColor } from '@/components/RepoScoreCard'
import OutputTabs from '@/components/OutputTabs'
import JobsOnboardingConfirm from '@/components/JobsOnboardingConfirm'
import InterviewPrep from '@/components/InterviewPrep'
import Sparkline from '@/components/Sparkline'
import { labelForTotal } from '@/lib/repo-score'
import { card, focusRing, lead, list, page, pageTitle, pane, primaryButton, repoName, secondaryButton, sectionTitle, textButton } from '@/components/dashboard-styles'
import { LANGUAGE_COLORS, fmtUpdated } from '@/components/GitHubRepoPicker'
import type { AnalyzeResponse, GitHubUserRepo } from '@/types'
import type { UserCourse } from '@/lib/course-store'
import type { User } from '@supabase/supabase-js'

// ─── Types ─────────────────────────────────────────────────────────────────────

type View = 'home' | 'past' | 'detail' | 'repos' | 'prep' | 'jobs'

// Job matching is hidden while Interview Prep is the focus. Set to true to bring
// back the sidebar tab and Home card (and restore the crons in vercel.json).
const SHOW_JOBS: boolean = false

type RepoFetchStatus = 'ok' | 'failed'

// One match within a repo section — the shape returned per-item by
// GET /api/jobs/matches (see docs/prd-job-matching-revamp.md JM-9). Repo
// attribution lives one level up (RepoMatchGroup.repoName), not on the
// match itself, since the grouped UI already makes it the section header.
interface RepoJobMatch {
  title: string
  company: string
  location: string | null
  techTags: string[]
  reason: string
  url: string
  matchRank: number
  postedAt: string | null
  // null when the matching engine's fallback path picked this candidate
  // without a GPT score (see lib/matching-engine.ts) — labeled as "Possible
  // fit" rather than hidden or given a fabricated number.
  confidence: number | null
}

// One section of the grouped jobs view — always present for every candidate
// repo, even with zero matches or a failed fetch (JM-12/13/14).
interface RepoMatchGroup {
  repoName: string
  fetchStatus: RepoFetchStatus
  matches: RepoJobMatch[]
}

interface SavedScore {
  id: string
  repo_url: string
  repo_name: string
  score: number | null
  label: string | null
  summary: string | null
  result: AnalyzeResponse
  created_at: string
}

function GithubIcon({ className }: { className?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

const scoreText = (score: number | null) => (score === null ? 'text-dash-muted' : scoreColor(score).text)
const scoreLabel = ({ score, label }: SavedScore) => label ?? (score === null ? 'Unscored' : labelForTotal(score))
const urlKey = (url: string) => url.toLowerCase().replace(/\/+$/, '')

// Every match now always shows — the confidence gate only decides how it's
// labeled, not whether it's shown at all (2026-07-20: "no repo left with a
// wall"). null means the matching engine's fallback picked this candidate
// without a GPT score at all, so it gets the lowest, most honest tier.
function matchFitTier(confidence: number | null) {
  if (confidence === null) {
    return { label: 'Possible fit', className: 'border-dash-line bg-dash-hover text-dash-muted' }
  }
  if (confidence >= 75) {
    return { label: 'Strong fit', className: 'border-dash-accent/20 bg-dash-accent/10 text-dash-accent' }
  }
  if (confidence >= 50) {
    return { label: 'Good fit', className: 'border-blue-400/20 bg-blue-400/10 text-blue-700' }
  }
  return { label: 'Possible fit', className: 'border-dash-line bg-dash-hover text-dash-muted' }
}

// One repo's full scan history, derived client-side from the flat `scores`
// rows (one row per scan) — no schema change needed to get a trend line.
interface RepoHistory {
  repoUrl: string
  repoName: string
  latest: SavedScore
  history: number[] // non-null scores, oldest → newest
  delta: number | null // latest - first, only set with 2+ scored scans
  scanCount: number
}

function buildRepoHistories(scores: SavedScore[]): RepoHistory[] {
  const byRepo = new Map<string, SavedScore[]>()
  for (const s of scores) {
    const bucket = byRepo.get(s.repo_url)
    if (bucket) bucket.push(s)
    else byRepo.set(s.repo_url, [s])
  }

  const histories: RepoHistory[] = []
  for (const [repoUrl, rows] of byRepo) {
    const sorted = [...rows].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    const latest = sorted[sorted.length - 1]
    const history = sorted.map((r) => r.score).filter((n): n is number => n !== null)
    const delta = history.length >= 2 ? history[history.length - 1] - history[0] : null
    histories.push({ repoUrl, repoName: latest.repo_name, latest, history, delta, scanCount: sorted.length })
  }

  return histories.sort((a, b) => new Date(b.latest.created_at).getTime() - new Date(a.latest.created_at).getTime())
}

function repoDashboardStats(histories: RepoHistory[]) {
  const scored = histories.map((h) => h.latest.score).filter((n): n is number => n !== null)
  const avg = scored.length ? Math.round(scored.reduce((sum, n) => sum + n, 0) / scored.length) : null
  const mostImproved = histories
    .filter((h) => h.delta !== null && h.delta > 0)
    .sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))[0] ?? null
  const needsAttention = histories.filter((h) => h.latest.score !== null && h.latest.score < 60).length
  return { total: histories.length, avg, mostImproved, needsAttention }
}

/** Your own repos don't need your username in front. */
const ownName = (name: string, username: string | null) =>
  username && name.toLowerCase().startsWith(`${username.toLowerCase()}/`) ? name.slice(username.length + 1) : name

// ─── GitHub repo row (Home and My GitHub Repos) ────────────────────────────────

function GithubRepoRow({ repo, histories, onScore }: { repo: GitHubUserRepo; histories: RepoHistory[]; onScore: (url: string) => void }) {
  const scored = histories.find((h) => urlKey(h.repoUrl) === urlKey(repo.htmlUrl))
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:gap-5 sm:py-3.5">
      <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
        <div className="min-w-0">
          <p className={repoName}>{repo.name}</p>
          <p className="mt-1 flex items-center gap-2 text-[13px] leading-5 text-dash-muted">
            {repo.language && <span className={`h-2 w-2 shrink-0 rounded-full ${LANGUAGE_COLORS[repo.language] ?? 'bg-dash-muted'}`} />}
            <span>{repo.language ? `${repo.language} · ` : ''}<span className="whitespace-nowrap">updated {fmtUpdated(repo.updatedAt)}</span></span>
          </p>
        </div>
        {scored && <ScoreNumber saved={scored.latest} />}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <button type="button" onClick={() => onScore(repo.htmlUrl)} className={`${secondaryButton} sm:w-32`}>
          <Gauge className="h-4 w-4 shrink-0 text-dash-accent" aria-hidden /> {scored ? 'Rescore' : 'Score'}<span className="sr-only"> {repo.name}</span>
        </button>
        <Link href={`/learn/${repoUrlToSlug(repo.htmlUrl)}?start=1`} prefetch={false} onClick={() => posthog.capture('prep_repo_clicked', { repo: repoUrlToSlug(repo.htmlUrl), action: 'Teach me', from: 'repos' })} className={`${secondaryButton} sm:w-32`}>
          <GraduationCap className="h-4 w-4 shrink-0 text-dash-accent" aria-hidden /> Teach me<span className="sr-only"> {repo.name}</span>
        </Link>
      </div>
    </li>
  )
}

function ScoreNumber({ saved }: { saved: SavedScore }) {
  return (
    <span className="flex shrink-0 flex-col-reverse items-end sm:flex-row sm:items-baseline sm:gap-4">
      <span className="text-xs leading-4 text-dash-secondary sm:text-[13px]">{scoreLabel(saved)}</span>
      <span className={`text-xl sm:text-right font-semibold tabular-nums sm:w-16 ${scoreText(saved.score)}`}>
        {saved.score ?? '—'}<span className="text-[13px] font-normal text-dash-muted max-sm:sr-only">/100</span>
      </span>
    </span>
  )
}

// ─── Repos scored grid ──────────────────────────────────────────────────────────

function ScoredRepoCard({ rh, githubUsername, onOpen }: { rh: RepoHistory; githubUsername: string | null; onOpen: () => void }) {
  const { score, created_at } = rh.latest
  const trend =
    rh.delta === null ? (rh.scanCount > 1 ? 'Flat across scans' : 'First scan, no trend yet')
    : rh.delta === 0 ? 'No change since first scan'
    : `${rh.delta > 0 ? `Up ${rh.delta}` : `Down ${-rh.delta}`} since first scan`

  return (
    <button type="button" onClick={onOpen} className={card}>
      <span className="flex w-full items-start justify-between gap-3">
        <span className={`line-clamp-2 min-w-0 ${repoName}`}>{ownName(rh.repoName, githubUsername)}</span>
        <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-dash-muted transition-colors group-hover:text-dash-text" aria-hidden />
      </span>
      <span className="mt-4 flex w-full items-baseline gap-2">
        <span className={`text-3xl font-semibold leading-none tabular-nums ${scoreText(score)}`}>{score ?? '—'}</span>
        <span className="text-sm text-dash-muted">/100</span>
        <span className="ml-auto text-sm text-dash-secondary">{scoreLabel(rh.latest)}</span>
      </span>
      {rh.history.length > 1 && <Sparkline points={rh.history} tone="muted" className="mt-4 h-9 w-full" />}
      <span className="mt-auto flex w-full items-center justify-between gap-3 pt-4 text-[13px] leading-5 text-dash-muted">
        <span>{trend}</span>
        <time dateTime={created_at}>{fmtUpdated(created_at)}</time>
      </span>
    </button>
  )
}

// Stats strip above the Repos Scored grid — every number is derived from
// the same `histories` the grid renders, nothing separately computed.
function ScoredStatsStrip({ stats }: { stats: ReturnType<typeof repoDashboardStats> }) {
  const improved = stats.mostImproved
  const items = [
    { label: 'Repos scored', value: stats.total },
    { label: 'Average score', value: stats.avg ?? '—' },
    { label: 'Most improved', value: improved ? `+${improved.delta}` : '—', title: improved ? `${improved.repoName} · +${improved.delta}` : 'Score a repo twice to see this' },
    { label: 'Need attention', value: stats.needsAttention },
  ]
  return (
    <dl className="mb-8 grid grid-cols-2 gap-y-6 border-y border-dash-line py-5 sm:grid-cols-4">
      {items.map(({ label, value, title }) => (
        <div key={label} title={title} className="flex flex-col-reverse">
          <dt className="mt-1 text-[13px] text-dash-secondary">{label}</dt>
          <dd className="text-2xl font-semibold tabular-nums leading-8 text-dash-text">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

interface NavItem {
  id: View
  label: string
  Icon: React.ComponentType<{ className?: string }>
  active: boolean
  badge: number | null
}

function NavButtons({ items, onSelect }: { items: NavItem[]; onSelect: (id: View) => void }) {
  return (
    <>
      {items.map(({ id, label, Icon, active, badge }) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelect(id)}
          aria-current={active ? 'page' : undefined}
          className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors md:min-h-10 ${focusRing} ${
            active ? 'bg-dash-hover text-dash-text' : 'text-dash-secondary hover:bg-dash-surface hover:text-dash-text'
          }`}
        >
          <Icon className="h-4 w-4 shrink-0" />
          {label}
          {badge !== null && (
            <span className="ml-auto text-xs tabular-nums text-dash-muted">
              {badge}
            </span>
          )}
        </button>
      ))}
    </>
  )
}

function JobMatchCard({ m }: { m: RepoJobMatch }) {
  const tier = matchFitTier(m.confidence)
  return (
    <div className="flex w-full flex-col rounded-xl border border-dash-line bg-dash-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-dash-text">{m.title}</p>
          <p className="mt-0.5 truncate text-xs text-dash-muted">
            {m.company}
            {m.location ? ` · ${m.location}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {m.postedAt && (
            <span className="rounded-full border border-dash-line bg-dash-hover px-2 py-0.5 text-[10px] text-dash-muted">
              Posted {fmtUpdated(m.postedAt)}
            </span>
          )}
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${tier.className}`}>
            {tier.label}
          </span>
        </div>
      </div>

      {m.techTags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {m.techTags.slice(0, 5).map((tag) => (
            <span key={tag} className="rounded-full border border-dash-line bg-dash-hover px-2 py-0.5 text-[10px] text-dash-secondary">
              {tag}
            </span>
          ))}
        </div>
      )}

      <p className="mt-3 text-sm leading-snug text-dash-secondary">{m.reason}</p>

      <div className="mt-4 flex items-center justify-end border-t border-dash-line pt-3">
        <a
          href={m.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => posthog.capture('job_match_apply_clicked', { company: m.company, confidence: m.confidence })}
          className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-dash-accent px-3 py-1.5 text-xs font-semibold text-dash-bg transition hover:bg-dash-accent-hover"
        >
          Apply <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  )
}

// Dynamic header/summary copy (JM-17) — reflects the actual match count and
// repo spread instead of a hardcoded number.
function jobsHeaderCopy(groups: RepoMatchGroup[] | null): string {
  if (groups === null) return 'Matching open roles to your GitHub repos.'
  if (groups.length === 0) return 'No eligible repos found to match against yet.'

  const totalMatches = groups.reduce((sum, g) => sum + g.matches.length, 0)
  const reposWithMatches = groups.filter((g) => g.matches.length > 0).length

  if (totalMatches === 0) {
    return `Checked ${groups.length} of your repos — no strong matches yet.`
  }

  return `${totalMatches} role${totalMatches === 1 ? '' : 's'} across ${reposWithMatches} of your project${reposWithMatches === 1 ? '' : 's'}.`
}

// ─── First-time teasers (blurred dashboard preview) ─────────────────────────────
// Shown instead of a plain "nothing here yet" box for brand-new accounts —
// the real dashboard shape, blurred and clearly labeled as a preview, so the
// payoff of scanning a repo is visible before the user has scanned one.

const TEASER_REPOS: { name: string; score: number; history: number[] }[] = [
  { name: 'campus-marketplace', score: 91, history: [72, 78, 85, 91] },
  { name: 'resume-parser-ml', score: 64, history: [58, 60, 55, 64] },
  { name: 'job-tracker-api', score: 78, history: [70, 74, 78] },
  { name: 'discord-bot-utils', score: 83, history: [83] },
]

function ScoredDashboardTeaser({ onScan }: { onScan: () => void }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-dash-line">
      <div aria-hidden className="pointer-events-none grid select-none grid-cols-1 gap-4 p-6 opacity-50 blur-[5px] sm:grid-cols-2">
        {TEASER_REPOS.map((r) => (
          <div key={r.name} className="rounded-xl border border-dash-line bg-dash-surface p-5">
            <p className={repoName}>{r.name}</p>
            <p className={`mt-4 text-3xl font-semibold leading-none ${scoreText(r.score)}`}>{r.score}</p>
            <Sparkline points={r.history} tone="muted" className="mt-4 h-9 w-full" />
          </div>
        ))}
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center bg-dash-bg/60 px-6 text-center">
        <p className={sectionTitle}>Your scores will show up here</p>
        <p className={`max-w-sm ${lead}`}>Score a repo to see how it does and what to fix. Score it again later to see what changed.</p>
        <button type="button" onClick={onScan} className={`mt-6 ${primaryButton}`}>
          Scan your first repo <ArrowRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  )
}

// Always the same teaser, regardless of GitHub/onboarding/match state — same
// idea as ContinueBannerTeaser/ScoredDashboardTeaser elsewhere on Home:
// illustrative rows blurred behind a centered CTA. Home teases; the Jobs tab
// (which onViewJobs routes to) is where real per-state handling (connect
// GitHub, run onboarding, show real matches, errors) actually lives.
function ApplyJobsSection({ onViewJobs }: { onViewJobs: () => void }) {
  return (
    <div className="flex flex-col rounded-2xl border border-dash-line bg-dash-surface p-7 lg:col-span-2">
      <h2 className="text-2xl font-bold tracking-tight text-dash-text">Apply to jobs</h2>
      <p className="mt-1 text-sm text-dash-muted">3 jobs matched to your GitHub profile and skills.</p>

      <div className="mt-6 space-y-3">
        {[1, 2, 3].map((n) => (
          <div key={n} className="flex items-center gap-3 rounded-lg bg-dash-surface px-4 py-3.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-dash-accent/15 text-xs font-bold text-dash-accent">
              {n}
            </span>
            <div aria-hidden className="h-3 select-none rounded-full bg-dash-line blur-[4px]" style={{ width: `${64 - n * 10}%` }} />
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={onViewJobs}
        className="mt-6 inline-flex w-fit items-center gap-1.5 rounded-full bg-dash-accent px-5 py-2.5 text-sm font-semibold text-dash-bg transition hover:brightness-110"
      >
        See your 3 matches <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

// ─── Main dashboard ────────────────────────────────────────────────────────────

export default function ProfilePage() {
  const router = useRouter()
  const [user, setUser]         = useState<User | null>(null)
  const [view, setView]         = useState<View>('home')
  const [scores, setScores]     = useState<SavedScore[]>([])
  const [selected, setSelected] = useState<SavedScore | null>(null)
  const [loading, setLoading]   = useState(true)
  const [githubRepos, setGithubRepos] = useState<GitHubUserRepo[] | null>(null)
  const [githubReposError, setGithubReposError] = useState('')
  const [courses, setCourses] = useState<UserCourse[]>([])
  const [jobMatchGroups, setJobMatchGroups] = useState<RepoMatchGroup[] | null>(null)
  const [jobMatchesError, setJobMatchesError] = useState('')
  const [jobMatchesRefreshing, setJobMatchesRefreshing] = useState(false)
  const [jobsProfile, setJobsProfile] = useState<{ onboarded: boolean; status: 'active' | 'needs_reonboarding'; repoNames: string[] } | null>(null)
  const [jobsProfileError, setJobsProfileError] = useState('')
  const [jobsConfirmMode, setJobsConfirmMode] = useState<'edit' | null>(null)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const mobileNavRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)

  const supabase = createClient()

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (mobileNavRef.current && !mobileNavRef.current.contains(e.target as Node)) {
        setMobileNavOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!mobileNavOpen) return
    function handleEscape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      setMobileNavOpen(false)
      menuButtonRef.current?.focus()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [mobileNavOpen])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) { router.replace('/'); return }
      setUser(data.session.user)
      const { data: rows } = await supabase
        .from('repo_scores')
        .select('*')
        .order('created_at', { ascending: false })
      setScores((rows as SavedScore[]) ?? [])
      setLoading(false)
    })
  }, [])

  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('view')
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL isn't known while server rendering
    if (wanted === 'repos' || wanted === 'prep' || wanted === 'past') setView(wanted)
  }, [])

  const githubUsername = user?.app_metadata?.provider === 'github' ? (user.user_metadata?.user_name ?? null) : null

  // One entry per distinct repo (not per scan) with its full score history —
  // backs the Repos Scored grid, its stats and the sidebar count.
  const repoHistories = useMemo(() => buildRepoHistories(scores), [scores])
  const scoredStats = useMemo(() => repoDashboardStats(repoHistories), [repoHistories])

  useEffect(() => {
    if (!githubUsername) return
    fetch('/api/github/repos')
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const data = await res.json()
        setGithubRepos(data.repos as GitHubUserRepo[])
      })
      .catch(() => setGithubReposError('Could not load your repos from GitHub.'))
  }, [githubUsername])

  // For the "Continue" button on Home. Home works without it, so a failure stays quiet.
  useEffect(() => {
    if (!user || view !== 'home') return
    let cancelled = false
    fetch('/api/courses')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data && !cancelled) setCourses(data.courses as UserCourse[]) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [user, view])

  // Checks the onboarding gate for job matching (issue #15) as soon as
  // GitHub is connected — not gated on the jobs view being open — so the
  // "Analyzing your projects…" work the confirm screen kicks off has as
  // much of a head start as possible (docs/prd-job-matching.md §9).
  useEffect(() => {
    if (!SHOW_JOBS || !githubUsername) return
    fetch('/api/jobs/profile')
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const data = await res.json()
        setJobsProfile({
          onboarded: data.onboarded as boolean,
          status: data.status as 'active' | 'needs_reonboarding',
          repoNames: data.repoNames as string[],
        })
      })
      .catch(() => setJobsProfileError('Could not check your job-matching setup.'))
  }, [githubUsername])

  // Fetches /api/jobs/matches (JM-9's grouped-by-repo shape). `refresh: true`
  // bypasses the daily cache — used by the manual refresh button (JM-16) and
  // the per-repo retry action (JM-14) so the candidate set is reflected
  // immediately rather than waiting a day.
  const fetchJobMatches = useCallback((opts?: { refresh?: boolean }) => {
    setJobMatchesError('')
    if (opts?.refresh) setJobMatchesRefreshing(true)
    return fetch(`/api/jobs/matches${opts?.refresh ? '?refresh=1' : ''}`)
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const data = await res.json()
        setJobMatchGroups(data.repos as RepoMatchGroup[])
      })
      .catch(() => setJobMatchesError('Could not load your matched roles right now.'))
      .finally(() => setJobMatchesRefreshing(false))
  }, [])

  // Only pull matches (the old live-compute path, unchanged by issue #15 —
  // see #17) once onboarding is actually done; otherwise the user is still
  // on the confirm screen and there's nothing meaningful to show yet. Home's
  // Apply-to-jobs card is a static teaser regardless of match state (always
  // routes into this tab), so this only needs to fire once the Jobs tab is
  // actually open.
  useEffect(() => {
    if (view !== 'jobs' || !githubUsername || jobMatchGroups !== null) return
    if (!jobsProfile?.onboarded) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the fetch as loading
    fetchJobMatches()
  }, [view, githubUsername, jobMatchGroups, jobsProfile, fetchJobMatches])

  // Onboarding confirm screen (issue #15). `jobsConfirmScreenMode` derives
  // straight from state rather than being tracked separately: an
  // unonboarded user is always shown the onboarding flow (nothing to
  // toggle), while 'edit' is an explicit, dismissible re-entry via the
  // "Edit my projects" affordance.
  const jobsConfirmScreenMode: 'onboarding' | 'edit' | null =
    jobsConfirmMode === 'edit' ? 'edit' : jobsProfile && !jobsProfile.onboarded ? 'onboarding' : null

  const openEditProjects = useCallback(() => {
    posthog.capture('jobs_edit_projects_clicked')
    setJobsConfirmMode('edit')
  }, [])
  const cancelEditProjects = useCallback(() => setJobsConfirmMode(null), [])

  const handleJobsProfileConfirmed = useCallback((repoNames: string[]) => {
    setJobsProfile((prev) => ({ onboarded: true, status: prev?.status ?? 'active', repoNames }))
    setJobsConfirmMode(null)
  }, [])

  const openDetail = (s: SavedScore) => { setSelected(s); setView('detail') }
  const rescan     = (s: SavedScore) => router.push(`/generate?repo=${encodeURIComponent(s.repo_url)}`)
  const scanRepo   = (repoUrl: string) => router.push(`/generate?repo=${encodeURIComponent(repoUrl)}`)

  const latest = scores[0]

  const navItems: NavItem[] = [
    { id: 'home', label: 'Home', Icon: Home, active: view === 'home', badge: null },
    { id: 'prep', label: 'Interview Prep', Icon: GraduationCap, active: view === 'prep', badge: null },
    { id: 'past', label: 'Repos Scored', Icon: Clock, active: view === 'past' || view === 'detail', badge: repoHistories.length > 0 ? repoHistories.length : null },
    ...(githubUsername
      ? [{ id: 'repos' as View, label: 'My GitHub Repos', Icon: GithubIcon, active: view === 'repos', badge: githubRepos && githubRepos.length > 0 ? githubRepos.length : null }]
      : []),
    ...(SHOW_JOBS ? [{ id: 'jobs' as View, label: 'My Job Postings', Icon: Briefcase, active: view === 'jobs', badge: null }] : []),
  ]

  const scoredUrls = repoHistories.map((rh) => rh.repoUrl)
  const reposLoading = loading || (!!githubUsername && githubRepos === null && !githubReposError)

  // Home offers one repo to score in a click: the newest one they haven't scored, or the newest if they've scored them all.
  const newestFirst = [...(githubRepos ?? [])].sort((a, b) => (b.pushedAt ?? b.updatedAt).localeCompare(a.pushedAt ?? a.updatedAt))
  const unscored = newestFirst.find((r) => !scoredUrls.some((url) => urlKey(url) === urlKey(r.htmlUrl)))
  const suggestedRepo = loading ? undefined : unscored ?? newestFirst[0]
  const suggested = suggestedRepo
    ? { name: suggestedRepo.name, rescore: !unscored, onScore: () => { posthog.capture('home_suggested_repo_clicked', { rescore: !unscored }); scanRepo(suggestedRepo.htmlUrl) } }
    : null

  const unfinished = courses.find((c) => c.status === 'ready' && (c.lessonsTotal === null || c.lessonsDone < c.lessonsTotal))
  const homeCourse = unfinished
    ? {
        name: ownName(unfinished.repo, githubUsername),
        href: `/learn/${unfinished.repo}`,
        started: unfinished.lessonsDone > 0,
        onOpen: () => posthog.capture('prep_repo_clicked', { repo: unfinished.repo, action: 'Continue', from: 'home' }),
      }
    : null

  const selectView = (id: View) => {
    posthog.capture('profile_nav_clicked', { tab: id })
    setView(id)
    setSelected(null)
  }

  return (
    <div className="flex h-dvh bg-dash-bg text-dash-text">

      {/* ── Sidebar ──────────────────────────────────────────────────────────── */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-dash-line p-3 md:flex">
        <button
          type="button"
          onClick={() => { setView('home'); setSelected(null) }}
          className={`mb-4 mt-2 w-fit rounded px-3 py-1 transition-opacity hover:opacity-80 ${focusRing}`}
          aria-label="RepoMax workspace home"
        >
          <Wordmark className="text-lg font-bold tracking-tight" />
        </button>
        <nav aria-label="Dashboard" className="flex-1 space-y-1">
          <NavButtons items={navItems} onSelect={selectView} />
        </nav>
        <ProfileButton variant="sidebar" onOpenScores={() => selectView('past')} />
      </aside>

      {/* ── Main ─────────────────────────────────────────────────────────────── */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">

        <header className="relative z-20 flex h-14 shrink-0 items-center justify-between border-b border-dash-line px-2.5 md:hidden">
          <div ref={mobileNavRef} className="flex items-center gap-1">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className={`flex h-11 w-11 items-center justify-center rounded-lg text-dash-secondary transition-colors hover:bg-dash-hover hover:text-dash-text ${focusRing}`}
              aria-label={mobileNavOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileNavOpen}
            >
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => { setView('home'); setSelected(null); setMobileNavOpen(false) }}
              className={`flex h-11 items-center rounded px-1 transition-opacity hover:opacity-80 ${focusRing}`}
              aria-label="RepoMax workspace home"
            >
              <Wordmark className="text-lg font-bold tracking-tight" />
            </button>

            {mobileNavOpen && (
              <nav aria-label="Dashboard" className="absolute inset-x-2.5 top-full z-30 mt-2 space-y-1 rounded-xl border border-dash-line bg-dash-surface p-1.5 shadow-xl shadow-black/10">
                <NavButtons items={navItems} onSelect={(id) => { selectView(id); setMobileNavOpen(false) }} />
              </nav>
            )}
          </div>
          <ProfileButton variant="avatar" onOpenScores={() => selectView('past')} />
        </header>

        {/* ═══ HOME ════════════════════════════════════════════════════════════ */}
        {view === 'home' && (
          <div className={pane}>
            <HomeStart
              loading={loading}
              latest={latest && latest.score !== null ? { name: ownName(latest.repo_name, githubUsername), total: latest.score } : null}
              suggested={suggested}
              course={homeCourse}
              onPickRepo={githubUsername && !githubReposError && githubRepos?.length !== 0 ? () => { posthog.capture('score_hero_clicked'); setView('repos') } : undefined}
              onPrep={() => { posthog.capture('prep_teaser_clicked'); setView('prep') }}
            />
            {SHOW_JOBS && (
              <div className={page}>
                <ApplyJobsSection onViewJobs={() => { posthog.capture('jobs_teaser_view_matches_clicked'); setView('jobs') }} />
              </div>
            )}
          </div>
        )}

        {/* ═══ PAST REPOS ══════════════════════════════════════════════════════ */}
        {view === 'past' && !selected && (
          <div className={pane}>
            <div className={page}>
              <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className={pageTitle}>Repos Scored</h1>
                  <p className={lead}>{loading ? 'Loading…' : scoredStats.total === 0 ? 'No repos scored yet.' : 'Your latest score for each repo.'}</p>
                </div>
                {/* With nothing scored yet, the preview below has the main button. */}
                <Link href="/generate" className={!loading && scoredStats.total === 0 ? secondaryButton : primaryButton}>
                  <Plus className="h-4 w-4" aria-hidden /> New score
                </Link>
              </div>

              {loading ? (
                <RowsSkeleton />
              ) : scoredStats.total === 0 ? (
                <ScoredDashboardTeaser onScan={() => router.push('/generate')} />
              ) : (
                <>
                  <ScoredStatsStrip stats={scoredStats} />
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {repoHistories.map((rh) => (
                      <ScoredRepoCard key={rh.repoUrl} rh={rh} githubUsername={githubUsername} onOpen={() => openDetail(rh.latest)} />
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ═══ MY GITHUB REPOS ═══════════════════════════════════════════════════ */}
        {view === 'repos' && (
          <div className={pane}>
            <div className={page}>
              <h1 className={pageTitle}>My GitHub Repos</h1>
              <p className={lead}>
                {githubRepos === null
                  ? githubReposError ? '' : 'Loading…'
                  : 'Score a repo, or learn how it works before an interview.'}
              </p>
              <Link href="/generate" className={`mb-4 mt-1 ${textButton}`}>Or paste a GitHub link <ArrowRight className="h-3.5 w-3.5" aria-hidden /></Link>

              {githubReposError && <p role="alert" className="text-sm text-dash-error">{githubReposError}</p>}
              {!githubReposError && githubRepos === null && <RowsSkeleton />}
              {githubRepos?.length === 0 && <p className="text-[15px] text-dash-secondary">No public repos found on your GitHub account yet.</p>}
              {githubRepos !== null && githubRepos.length > 0 && (
                <ul className={list}>{githubRepos.map((repo) => <GithubRepoRow key={repo.name} repo={repo} histories={repoHistories} onScore={scanRepo} />)}</ul>
              )}
            </div>
          </div>
        )}

        {/* ═══ INTERVIEW PREP ═════════════════════════════════════════════════════ */}
        {view === 'prep' && (
          <InterviewPrep
            githubRepos={githubRepos}
            reposLoading={reposLoading}
            reposError={githubReposError}
            scoredUrls={scoredUrls}
          />
        )}

        {/* ═══ MY JOB POSTINGS ═══════════════════════════════════════════════════ */}
        {view === 'jobs' && (
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-5xl px-6 py-8 sm:px-8 sm:py-10">

              <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-dash-text">My job postings</h1>
                  <p className="mt-1 text-sm text-dash-muted">
                    {jobsConfirmScreenMode ? 'One-time setup — confirm the projects that represent you.' : jobsHeaderCopy(jobMatchGroups)}
                  </p>
                </div>
                {githubUsername && jobsProfile?.onboarded && !jobsConfirmScreenMode && (
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <button
                      type="button"
                      onClick={openEditProjects}
                      className="text-xs font-medium text-dash-accent underline-offset-2 transition hover:text-dash-accent-hover hover:underline"
                    >
                      Edit my projects for tomorrow&apos;s matching
                    </button>
                    <span className="text-[11px] text-dash-muted">Matching runs once a day — changes apply to the next run.</span>
                  </div>
                )}
              </div>

              {!githubUsername && (
                <div className="flex flex-col items-center rounded-xl border border-dashed border-dash-line px-6 py-16 text-center">
                  <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-dash-hover">
                    <Briefcase className="h-4 w-4 text-dash-muted" />
                  </span>
                  <p className="text-sm font-medium text-dash-secondary">Connect GitHub to get matched.</p>
                  <p className="mt-1 max-w-sm text-xs text-dash-muted">
                    Job matching is available for accounts signed in with GitHub — it looks at 3-4 of your active public repos (no forks, no empty ones).
                  </p>
                </div>
              )}

              {githubUsername && jobsProfileError && (
                <div className="flex flex-col items-center rounded-xl border border-dashed border-red-400/25 bg-dash-surface px-6 py-16 text-center">
                  <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-dash-hover">
                    <Briefcase className="h-4 w-4 text-dash-error" />
                  </span>
                  <p className="text-sm font-medium text-dash-error">{jobsProfileError}</p>
                </div>
              )}

              {githubUsername && !jobsProfileError && jobsProfile === null && (
                <div className="space-y-8">
                  {[...Array(3)].map((_, i) => (
                    <div key={i}>
                      <div className="mb-3 h-4 w-32 animate-pulse rounded bg-dash-line" />
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="rounded-xl border border-dash-line bg-dash-surface p-5">
                          <div className="h-4 w-2/3 animate-pulse rounded bg-dash-line" />
                          <div className="mt-2 h-3 w-1/2 animate-pulse rounded bg-dash-line" />
                          <div className="mt-4 h-3 w-full animate-pulse rounded bg-dash-line" />
                          <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-dash-line" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {githubUsername && jobsProfile !== null && jobsConfirmScreenMode && (
                <>
                  {githubReposError && <p className="text-sm text-dash-error">{githubReposError}</p>}
                  {!githubReposError && githubRepos === null && (
                    <div className="space-y-2">
                      {[...Array(3)].map((_, i) => (
                        <div key={i} className="h-[60px] animate-pulse rounded-xl border border-dash-line bg-dash-surface" />
                      ))}
                    </div>
                  )}
                  {!githubReposError && githubRepos !== null && (
                    <JobsOnboardingConfirm
                      mode={jobsConfirmScreenMode}
                      githubRepos={githubRepos}
                      initialRepoNames={jobsProfile.repoNames}
                      onComplete={handleJobsProfileConfirmed}
                      onCancel={jobsConfirmScreenMode === 'edit' ? cancelEditProjects : undefined}
                    />
                  )}
                </>
              )}

              {githubUsername && jobsProfile !== null && jobsProfile.onboarded && !jobsConfirmScreenMode && (
                <>
                  <div className="mb-6 flex items-center gap-2.5 rounded-lg border border-dash-accent/15 bg-dash-accent/[0.04] px-4 py-2.5 text-xs text-dash-secondary">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-dash-accent" />
                    Your top 3 matches are emailed to you every day at 8:00 AM. This page always shows today&apos;s set.
                  </div>

                  {jobMatchesError && jobMatchGroups !== null && (
                    <p className="mb-6 text-sm text-dash-error">{jobMatchesError}</p>
                  )}

                  {jobMatchGroups === null && !jobMatchesError && (
                    <div className="space-y-8">
                      {[...Array(3)].map((_, i) => (
                        <div key={i}>
                          <div className="mb-3 h-4 w-32 animate-pulse rounded bg-dash-line" />
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="rounded-xl border border-dash-line bg-dash-surface p-5">
                              <div className="h-4 w-2/3 animate-pulse rounded bg-dash-line" />
                              <div className="mt-2 h-3 w-1/2 animate-pulse rounded bg-dash-line" />
                              <div className="mt-4 h-3 w-full animate-pulse rounded bg-dash-line" />
                              <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-dash-line" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {jobMatchGroups === null && jobMatchesError && (
                    <div className="flex flex-col items-center rounded-xl border border-dashed border-red-400/25 bg-dash-surface px-6 py-16 text-center">
                      <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-dash-hover">
                        <Briefcase className="h-4 w-4 text-dash-error" />
                      </span>
                      <p className="text-sm font-medium text-dash-error">{jobMatchesError}</p>
                      <p className="mt-1 max-w-sm text-xs text-dash-muted">Something went wrong loading your matched roles.</p>
                      <button
                        type="button"
                        onClick={() => fetchJobMatches({ refresh: true })}
                        disabled={jobMatchesRefreshing}
                        className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-dash-line bg-dash-surface px-3 py-1.5 text-xs font-semibold text-dash-secondary transition hover:border-dash-control hover:text-dash-text disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${jobMatchesRefreshing ? 'animate-spin' : ''}`} />
                        {jobMatchesRefreshing ? 'Refreshing…' : 'Refresh matches'}
                      </button>
                    </div>
                  )}

                  {jobMatchGroups !== null && jobMatchGroups.length === 0 && (
                    <div className="flex flex-col items-center rounded-xl border border-dashed border-dash-line px-6 py-16 text-center">
                      <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-dash-hover">
                        <Briefcase className="h-4 w-4 text-dash-muted" />
                      </span>
                      <p className="text-sm font-medium text-dash-secondary">No eligible repos found yet.</p>
                      <p className="mt-1 max-w-sm text-xs text-dash-muted">
                        We match against active, non-fork public repos — push something and refresh.
                      </p>
                    </div>
                  )}

                  {jobMatchGroups !== null && jobMatchGroups.length > 0 && (() => {
                    // Flat list, not grouped by repo (2026-07-20): each
                    // card's reason text already names the repo it came
                    // from, so a per-repo section header is redundant —
                    // just show the (already capped to DISPLAY_TOTAL_CAP,
                    // one-per-repo) matches themselves.
                    const flatMatches = jobMatchGroups.flatMap((g) => g.matches)
                    if (flatMatches.length === 0) {
                      return (
                        <div className="flex flex-col items-center rounded-xl border border-dashed border-dash-line px-6 py-16 text-center">
                          <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-dash-hover">
                            <Briefcase className="h-4 w-4 text-dash-muted" />
                          </span>
                          <p className="text-sm font-medium text-dash-secondary">No strong match yet.</p>
                          <p className="mt-1 max-w-sm text-xs text-dash-muted">
                            We only surface roles that genuinely fit — nothing forced to fill a slot.
                          </p>
                        </div>
                      )
                    }
                    return (
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {flatMatches.map((m, i) => (
                          <JobMatchCard key={`${m.title}-${m.company}-${i}`} m={m} />
                        ))}
                      </div>
                    )
                  })()}
                </>
              )}
            </div>
          </div>
        )}

        {/* ═══ DETAIL ══════════════════════════════════════════════════════════ */}
        {view === 'detail' && selected && (
          <div className={pane}>
            <div className={page}>
              <button type="button" onClick={() => { setView('past'); setSelected(null) }} className={textButton}>
                <ArrowLeft className="h-4 w-4" aria-hidden /> Repos Scored
              </button>
              <div className="mb-10 mt-3 flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="break-words font-mono text-xl font-semibold text-dash-text sm:text-[28px] sm:leading-[34px]">{selected.repo_name}</h1>
                  <p className="mt-1 text-[13px] text-dash-muted">Scored {fmtDate(selected.created_at)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <a href={selected.repo_url} target="_blank" rel="noopener noreferrer" className={`${secondaryButton} sm:h-13 sm:px-6`}>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden /> GitHub
                  </a>
                  <button type="button" onClick={() => rescan(selected)} className={primaryButton}>Rescore</button>
                </div>
              </div>

              <OutputTabs data={selected.result} repoUrl={selected.repo_url} isLoading={false} dashboard />
            </div>
          </div>
        )}

      </main>
    </div>
  )
}
