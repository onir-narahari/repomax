'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import posthog from 'posthog-js'
import { ArrowRight, Search } from 'lucide-react'
import { LANGUAGE_COLORS, fmtUpdated } from '@/components/GitHubRepoPicker'
import { repoUrlToSlug, validateRepoUrl } from '@/lib/repo-url'
import { lastCommit, searchPrepRepos, sortPrepRepos, type PrepRepo } from '@/lib/prep-repos'
import type { UserCourse } from '@/lib/course-store'
import type { GitHubUserRepo } from '@/types'

const POLL_MS = 15_000
const learnHref = (repo: string, start: boolean) => `/learn/${repo}${start ? '?start=1' : ''}`
const grid = 'mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3'

function cardState(r: PrepRepo): { note: string; action: string; start: boolean } {
  const { course } = r
  if (!course) return { note: 'Not started', action: 'Teach me', start: true }
  if (course.status === 'building') return { note: `Building your course… ${course.buildPercent ?? 0}%`, action: 'View', start: false }
  if (course.status === 'failed') return { note: "Couldn't build this one", action: 'View', start: false }
  const { lessonsDone, lessonsTotal } = course
  if (lessonsTotal === null) return { note: 'Ready to start', action: 'Start', start: false }
  if (lessonsDone >= lessonsTotal) return { note: `All ${lessonsTotal} lessons done`, action: 'Review', start: false }
  return { note: `${lessonsDone} of ${lessonsTotal} lessons done`, action: 'Continue', start: false }
}

const trackClick = (repo: string, action: string, from: string) => posthog.capture('prep_repo_clicked', { repo, action, from })

function RepoMeta({ github }: { github?: GitHubUserRepo }) {
  if (!github) return null
  return (
    <>
      {github.language && <span className={`h-2 w-2 shrink-0 rounded-full ${LANGUAGE_COLORS[github.language] ?? 'bg-[#687386]'}`} />}
      <span className="truncate">{github.language ? `${github.language} · ` : ''}last commit {fmtUpdated(lastCommit(github))}</span>
    </>
  )
}

function PrepRepoCard({ item }: { item: PrepRepo }) {
  const { repo, github, course } = item
  const { note, action, start } = cardState(item)
  return (
    <Link
      href={learnHref(repo, start)}
      prefetch={false}
      onClick={() => trackClick(repo, action, course ? 'started' : 'suggested')}
      className="group flex w-full flex-col rounded-xl border border-[#1E2A3D] bg-[#0D111C] p-5 text-left transition hover:border-[#F9A8D4]/45 hover:bg-[#0F1420]"
    >
      <p className="truncate font-mono text-sm font-medium text-[#F5F3EA]" title={repo}>{github?.name ?? repo}</p>
      <p className="mt-2 flex h-4 items-center gap-2 text-xs text-[#687386]"><RepoMeta github={github} /></p>
      {!!course?.lessonsTotal && (
        <div className="mt-4 h-1 overflow-hidden rounded-full bg-[#1E2A3D]">
          <div className="h-full rounded-full bg-[#F9A8D4]" style={{ width: `${Math.round((course.lessonsDone / course.lessonsTotal) * 100)}%` }} />
        </div>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 pt-5">
        <span className="truncate text-xs text-[#9AA3B5]">{note}</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F9A8D4]/15 px-3 py-1.5 text-xs font-semibold text-[#F9A8D4] transition group-hover:bg-[#F9A8D4]/25">
          {action} <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </Link>
  )
}

function PrepRepoRow({ item }: { item: PrepRepo }) {
  const { action, start } = cardState(item)
  return (
    <li>
      <Link
        href={learnHref(item.repo, start)}
        prefetch={false}
        onClick={() => trackClick(item.repo, action, 'list')}
        className="flex items-center gap-4 px-4 py-3 transition hover:bg-[#111827]/60"
      >
        <span className="min-w-0 flex-1 truncate font-mono text-sm text-[#F5F3EA]" title={item.repo}>{item.github?.name ?? item.repo}</span>
        <span className="hidden min-w-0 items-center gap-2 text-xs text-[#687386] sm:flex"><RepoMeta github={item.github} /></span>
        <span className="w-20 shrink-0 text-right text-xs font-semibold text-[#F9A8D4]">{action} →</span>
      </Link>
    </li>
  )
}

/** One box for both jobs: filter your own repos, or paste a link to any public one. */
function FindRepo({ all, hidden }: { all: PrepRepo[]; hidden: boolean }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const typed = query.trim()
  const link = typed && !validateRepoUrl(typed) ? repoUrlToSlug(typed) : null
  const known = link ? all.find((r) => r.repo.toLowerCase() === link.toLowerCase()) : undefined
  const results: PrepRepo[] = link ? [known ?? { repo: link }] : typed ? searchPrepRepos(all, typed) : showAll ? all : []

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (typed && results.length === 1) router.push(learnHref(results[0].repo, cardState(results[0]).start))
  }

  return (
    <section className="mt-10">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold text-[#F5F3EA]">{all.length > 0 ? 'Looking for another project?' : 'Paste a project to start'}</h2>
        {!typed && hidden && (
          <button type="button" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} className="shrink-0 text-sm font-medium text-[#F9A8D4] hover:brightness-110">
            {showAll ? 'Hide repos' : `View all ${all.length} repos`}
          </button>
        )}
      </div>
      <form onSubmit={submit} className="relative mt-3">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#687386]" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search your repos or paste a GitHub link"
          placeholder={all.length > 0 ? 'Search your repos, or paste any GitHub link' : 'github.com/owner/repo'}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="w-full rounded-xl border border-[#242B3A] bg-[#090D16] py-3 pl-11 pr-4 text-sm text-[#F5F3EA] placeholder:text-[#687386] focus:border-[#334155] focus:outline-none focus:ring-2 focus:ring-[#F9A8D4]/20"
        />
      </form>

      {results.length > 0 && (
        <ul className="mt-3 divide-y divide-[#1E2A3D] overflow-hidden rounded-xl border border-[#1E2A3D] bg-[#0D111C]">
          {results.map((r) => <PrepRepoRow key={r.repo.toLowerCase()} item={r} />)}
        </ul>
      )}
      {typed && results.length === 0 && (
        <p role="status" className="mt-3 text-sm text-[#9AA3B5]">No repo matches that. You can paste a full link, like github.com/owner/repo.</p>
      )}
    </section>
  )
}

interface Props {
  githubRepos: GitHubUserRepo[] | null
  reposLoading: boolean
  reposError: string
  scoredUrls: string[]
}

export default function InterviewPrep({ githubRepos, reposLoading, reposError, scoredUrls }: Props) {
  const [courses, setCourses] = useState<UserCourse[] | null>(null)
  const [coursesError, setCoursesError] = useState(false)
  const building = !!courses?.some((c) => c.status === 'building')

  useEffect(() => {
    let cancelled = false
    const load = () =>
      fetch('/api/courses')
        .then(async (res) => {
          if (!res.ok) throw new Error()
          const data = await res.json()
          if (!cancelled) { setCourses(data.courses as UserCourse[]); setCoursesError(false) }
        })
        .catch(() => { if (!cancelled) setCoursesError(true) })
    void load()
    const timer = building ? setInterval(load, POLL_MS) : undefined
    return () => { cancelled = true; clearInterval(timer) }
  }, [building])

  const loading = reposLoading || (courses === null && !coursesError)
  const { all, started, suggested } = sortPrepRepos({ courses: courses ?? [], githubRepos: githubRepos ?? [], scoredUrls })

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-8 sm:px-8 sm:py-10">
        <h1 className="text-2xl font-semibold tracking-tight text-[#F5F3EA]">Interview prep</h1>
        <p className="mt-1 text-sm text-[#687386]">Pick the project you&apos;d talk about in an interview. We&apos;ll teach you how it works.</p>

        {reposError && <p className="mt-6 text-sm text-red-400">{reposError}</p>}
        {coursesError && <p className="mt-6 text-sm text-red-400">Could not load your course progress. Refresh to try again.</p>}

        {loading ? (
          <div className={grid}>
            {[0, 1, 2].map((i) => <div key={i} className="h-[136px] animate-pulse rounded-xl bg-[#0D111C]" />)}
          </div>
        ) : (
          <>
            {started.length > 0 && (
              <section className="mt-8">
                <h2 className="text-base font-semibold text-[#F5F3EA]">Your courses</h2>
                <div className={grid}>{started.map((r) => <PrepRepoCard key={r.repo.toLowerCase()} item={r} />)}</div>
              </section>
            )}
            {suggested.length > 0 && (
              <section className="mt-8">
                <h2 className="text-base font-semibold text-[#F5F3EA]">{started.length > 0 ? 'Learn another one' : 'Start with one of these'}</h2>
                <div className={grid}>{suggested.map((r) => <PrepRepoCard key={r.repo.toLowerCase()} item={r} />)}</div>
              </section>
            )}
            <FindRepo all={all} hidden={all.length > started.length + suggested.length} />
          </>
        )}
      </div>
    </div>
  )
}

const TEASER_ROWS = ['How your project works, step by step', 'Why it was built that way', 'What an interviewer will ask you']

/** Home card. Always the same: the tab itself shows real progress. */
export function InterviewPrepTeaser({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="flex flex-col rounded-2xl border border-[#1E2A3D] bg-[#0D111C] p-7 lg:col-span-2">
      <h2 className="text-2xl font-bold tracking-tight text-[#F5F3EA]">Prep for interviews</h2>
      <p className="mt-1 text-sm text-[#687386]">Learn your own code well enough to explain it.</p>
      <ol className="mt-6 space-y-3">
        {TEASER_ROWS.map((row, i) => (
          <li key={row} className="flex items-center gap-3 rounded-lg bg-[#090D16] px-4 py-3.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F9A8D4]/15 text-xs font-bold text-[#F9A8D4]">{i + 1}</span>
            <span className="text-sm text-[#9AA3B5]">{row}</span>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={onOpen}
        className="mt-6 inline-flex w-fit items-center gap-1.5 rounded-lg bg-[#F9A8D4] px-5 py-2.5 text-sm font-semibold text-[#070A12] transition hover:brightness-110"
      >
        Pick a project <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
