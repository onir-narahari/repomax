'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import posthog from 'posthog-js'
import { ArrowRight, Search } from 'lucide-react'
import { LANGUAGE_COLORS, fmtUpdated } from '@/components/GitHubRepoPicker'
import LessonDemo from '@/components/LessonDemo'
import RowsSkeleton from '@/components/RowsSkeleton'
import { focusRing, lead, list, page, pageTitle, pane, panel, primaryButton, repoName, row, rowAction, rowActionPrimary, secondaryButton, sectionTitle, textButton } from '@/components/dashboard-styles'
import { repoUrlToSlug, validateRepoUrl } from '@/lib/repo-url'
import { lastCommit, searchPrepRepos, sortPrepRepos, type PrepRepo } from '@/lib/prep-repos'
import type { UserCourse } from '@/lib/course-store'
import type { GitHubUserRepo } from '@/types'

const POLL_MS = 15_000
const learnHref = (repo: string, start: boolean) => `/learn/${repo}${start ? '?start=1' : ''}`

function cardState(r: PrepRepo): { note: string; action: string; start: boolean } {
  const { course } = r
  if (!course) return { note: '', action: 'Teach me', start: true }
  if (course.status === 'building') return { note: `Building your course… ${course.buildPercent ?? 0}%`, action: 'View', start: false }
  if (course.status === 'failed') return { note: "Couldn't build this one", action: 'See why', start: false }
  const { lessonsDone, lessonsTotal } = course
  if (lessonsTotal === null) return { note: 'Ready to start', action: 'Start', start: false }
  if (lessonsDone >= lessonsTotal) return { note: `All ${lessonsTotal} lessons done`, action: 'Review', start: false }
  return { note: `${lessonsDone} of ${lessonsTotal} lessons done`, action: 'Continue', start: false }
}

const trackClick = (repo: string, action: string, from: string) => posthog.capture('prep_repo_clicked', { repo, action, from })
const shortName = (item: PrepRepo) => item.github?.name ?? item.repo // someone else's repo keeps its owner
const isUnfinished = ({ course: c }: PrepRepo) => c?.status === 'ready' && (c.lessonsTotal === null || c.lessonsDone < c.lessonsTotal)

// On a phone the two buttons share a line under the repo. Test me can't go inside the row's link, so it's placed over the gap left for it.
const stacked = 'max-sm:flex-col max-sm:items-stretch max-sm:gap-3'
const besideAction = 'max-sm:absolute max-sm:bottom-3 max-sm:right-0 max-sm:w-[calc(50%-4px)]'

function RepoMeta({ github }: { github?: GitHubUserRepo }) {
  if (!github) return null
  return (
    <span className="mt-1 flex items-center gap-2 text-[13px] leading-5 text-dash-muted">
      {github.language && <span className={`h-2 w-2 shrink-0 rounded-full ${LANGUAGE_COLORS[github.language] ?? 'bg-dash-muted'}`} />}
      <span>{github.language ? `${github.language} · ` : ''}<span className="whitespace-nowrap">last commit {fmtUpdated(lastCommit(github))}</span></span>
    </span>
  )
}

/** Practice works on any repo, with or without a course. Beside the row, not in it: the row is already a link. */
function TestLink({ item, className }: { item: PrepRepo; className: string }) {
  return (
    <Link href={`/practice/${item.repo}?start=1`} prefetch={false} onClick={() => trackClick(item.repo, 'Test me', 'test')} className={`${secondaryButton} ${className}`}>
      Test me<span className="sr-only"> on {shortName(item)}</span>
    </Link>
  )
}

function PrepRepoRow({ item, from, primary = false }: { item: PrepRepo; from: string; primary?: boolean }) {
  const { note, action, start } = cardState(item)
  const noteColor = item.course?.status === 'failed' ? 'text-dash-error' : 'text-dash-secondary'
  return (
    <li className="relative flex flex-col sm:flex-row sm:items-center sm:gap-5">
      <Link href={learnHref(item.repo, start)} prefetch={false} onClick={() => trackClick(item.repo, action, from)} className={`min-w-0 flex-1 ${row} ${stacked}`}>
        <span className="min-w-0 flex-1">
          <span className={`block ${repoName}`}>{shortName(item)}</span>
          <RepoMeta github={item.github} />
          {note && <span className={`mt-1 block text-[13px] leading-5 sm:hidden ${noteColor}`}>{note}</span>}
        </span>
        {note && <span className={`hidden shrink-0 text-[13px] sm:block ${noteColor}`}>{note}</span>}
        <span className={`${primary ? rowActionPrimary : rowAction} max-sm:w-[calc(50%-4px)] sm:w-32`}>{action} <ArrowRight className="h-3.5 w-3.5" aria-hidden /></span>
      </Link>
      <TestLink item={item} className={besideAction} />
    </li>
  )
}

/** A repo to start on: a row like the others, or a card where three fit side by side. */
function SuggestedRepo({ item, primary }: { item: PrepRepo; primary: boolean }) {
  const { action, start } = cardState(item)
  return (
    <li className="relative flex flex-col sm:flex-row sm:items-center sm:gap-5 cards:items-stretch">
      <Link
        href={learnHref(item.repo, start)}
        prefetch={false}
        onClick={() => trackClick(item.repo, action, 'suggested')}
        className={`min-w-0 flex-1 ${row} ${stacked} cards:mx-0 cards:flex-col cards:items-start cards:gap-5 cards:rounded-xl cards:border cards:border-dash-line cards:bg-dash-surface cards:p-5 cards:hover:border-dash-control cards:hover:bg-dash-hover`}
      >
        <span className="min-w-0 flex-1 cards:w-full">
          <span className={`block ${repoName}`}>{shortName(item)}</span>
          <RepoMeta github={item.github} />
          {item.github?.description && <span className="mt-3 hidden text-sm leading-5 text-dash-secondary cards:line-clamp-2">{item.github.description}</span>}
        </span>
        <span className={`${primary ? rowActionPrimary : rowAction} max-sm:w-[calc(50%-4px)] sm:w-32`}>{action} <ArrowRight className="h-3.5 w-3.5" aria-hidden /></span>
      </Link>
      <TestLink item={item} className={`${besideAction} cards:absolute cards:bottom-5 cards:left-40`} />
    </li>
  )
}

function ContinuePanel({ item }: { item: PrepRepo }) {
  const { note, action, start } = cardState(item)
  const { lessonsDone, lessonsTotal } = item.course!
  return (
    <section className={`mt-10 p-5 sm:p-8 ${panel}`}>
      <h2 className={sectionTitle}>{lessonsDone > 0 ? 'Pick up where you left off' : 'Your course is ready'}</h2>
      <div className="mt-5 flex flex-col gap-6 sm:flex-row sm:items-end sm:gap-8">
        <div className="min-w-0 flex-1">
          <p className={repoName}>{shortName(item)}</p>
          <p className="mt-1 text-[13px] leading-5 text-dash-secondary">{note}</p>
          {!!lessonsTotal && (
            <div className="mt-4 flex gap-1.5" aria-hidden>
              {Array.from({ length: lessonsTotal }, (_, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < lessonsDone ? 'bg-dash-accent' : 'bg-dash-control'}`} />)}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link href={learnHref(item.repo, start)} prefetch={false} onClick={() => trackClick(item.repo, action, 'started')} className={primaryButton}>
            {action} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
          <TestLink item={item} className="sm:h-13 sm:px-6" />
        </div>
      </div>
    </section>
  )
}

/** One box for both jobs: filter your own repos, or paste a link to any public one. Children show when it's empty. */
function FindRepo({ all, alwaysSubmit, children }: { all: PrepRepo[]; alwaysSubmit: boolean; children: React.ReactNode }) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const typed = query.trim()
  const link = typed && !validateRepoUrl(typed) ? repoUrlToSlug(typed) : null
  const known = link ? all.find((r) => r.repo.toLowerCase() === link.toLowerCase()) : undefined
  const results: PrepRepo[] = link ? [known ?? { repo: link }] : typed ? searchPrepRepos(all, typed) : []
  const only = results.length === 1 ? cardState(results[0]) : null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (only) router.push(learnHref(results[0].repo, only.start))
    else inputRef.current?.focus()
  }

  return (
    <>
      <form onSubmit={submit} className="mt-6 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-dash-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search your repos or paste a GitHub link"
            placeholder={all.length > 0 ? 'Search, or paste a GitHub link' : 'github.com/owner/repo'}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className={`h-13 w-full rounded-full border border-dash-control bg-dash-surface pl-12 pr-5 text-base text-dash-text placeholder:text-dash-muted sm:text-[15px] ${focusRing}`}
          />
        </div>
        {(only || alwaysSubmit) && <button type="submit" className={primaryButton}>{only?.action ?? 'Teach me'} <ArrowRight className="h-4 w-4" aria-hidden /></button>}
      </form>

      {results.length > 0 && <ul className={`mt-6 ${list}`}>{results.map((r) => <PrepRepoRow key={r.repo.toLowerCase()} item={r} from="list" />)}</ul>}
      {typed && results.length === 0 && (
        <p role="status" className="mt-4 text-[15px] text-dash-secondary">No repo matches that. You can paste a full link, like github.com/owner/repo.</p>
      )}
      {!typed && children}
    </>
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
  const [showAll, setShowAll] = useState(false)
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
  const current = started.find(isUnfinished)
  const others = started.filter((r) => r !== current)
  const isNew = courses !== null && started.length === 0
  const hasMore = all.length > started.length + suggested.length

  return (
    <div className={pane}>
      <div className={page}>
        <h1 className={pageTitle}>Interview Prep</h1>
        <p className={lead}>Pick the project you&apos;d talk about in an interview. We&apos;ll teach you how it works, or test you on it.</p>

        {(reposError || coursesError) && (
          <div role="alert" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 text-sm leading-5 text-dash-error">
            <p>We couldn&apos;t load {[reposError && 'your GitHub repos', coursesError && 'your course progress'].filter(Boolean).join(' or ')}.</p>
            {/* Not reload(): the address may not say which tab is open. */}
            <button type="button" onClick={() => window.location.assign('/profile?view=prep')} className={secondaryButton}>Try again</button>
          </div>
        )}

        {loading ? (
          <>
            <div className="mt-6 h-13 animate-pulse rounded-full bg-dash-surface" />
            <div className="mt-10"><RowsSkeleton /></div>
          </>
        ) : (
          <FindRepo all={all} alwaysSubmit={!current && suggested.length === 0}>
            {current && <ContinuePanel item={current} />}
            {others.length > 0 && (
              <section className="mt-10">
                <h2 className={sectionTitle}>{current ? 'Your other courses' : 'Your courses'}</h2>
                <ul className={`mt-3 ${list}`}>{others.map((r) => <PrepRepoRow key={r.repo.toLowerCase()} item={r} from="started" />)}</ul>
              </section>
            )}
            {suggested.length > 0 && (
              <section className="mt-10">
                <div className="flex items-center justify-between gap-4">
                  <h2 className={sectionTitle}>{showAll ? 'All your repos' : started.length > 0 ? 'Learn another one' : 'Start with one of these'}</h2>
                  {hasMore && (
                    <button type="button" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll} className={textButton}>
                      {showAll ? 'Show fewer' : `View all ${all.length} repos`}
                    </button>
                  )}
                </div>
                {showAll ? (
                  <ul className={`mt-3 ${list}`}>{all.map((r) => <PrepRepoRow key={r.repo.toLowerCase()} item={r} from="list" primary={!current && r === suggested[0]} />)}</ul>
                ) : (
                  <div className="@container mt-4">
                    <ul className={`${list} cards:grid cards:grid-cols-3 cards:gap-4 cards:divide-y-0 cards:border-y-0`}>
                      {suggested.map((r, i) => <SuggestedRepo key={r.repo.toLowerCase()} item={r} primary={!current && i === 0} />)}
                    </ul>
                  </div>
                )}
              </section>
            )}
            {isNew && !showAll && (
              <section className="mt-14">
                <h2 className={sectionTitle}>Try a lesson</h2>
                <p className={`mb-5 ${lead}`}>This one explains an example chatbot. Yours will use your own code.</p>
                <LessonDemo place="prep" />
              </section>
            )}
          </FindRepo>
        )}
      </div>
    </div>
  )
}
