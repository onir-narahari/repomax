'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import posthog from 'posthog-js'
import { ArrowLeft } from 'lucide-react'
import AuthModal from '@/components/AuthModal'
import LessonFrame from '@/components/LessonFrame'
import ProPaywall from '@/components/ProPaywall'
import type { BuildProgress, Progress } from '@/lib/course-store'
import type { Lesson } from '@/lib/lesson'

const POLL_MS = 3_000

interface ReadyCourse {
  status: 'ready'
  courseId: string
  lesson: Lesson
  progress: Progress | null
  updating: boolean
  outdated: boolean
  build: BuildProgress | null
}
type CourseState = { status: 'loading' | 'signed-out' | 'none' } | { status: 'building'; build?: BuildProgress | null } | { status: 'failed'; error: string } | ReadyCourse

const MESSAGES: Record<string, string> = {
  FREE_USED: 'Updating a course needs Pro, which isn\'t open yet. This version stays yours.',
  TRY_TOMORROW: "This didn't work a few times today. Try again tomorrow.",
  SITE_FULL: "We've hit today's limit for new courses across RepoMax. Try again tomorrow.",
  RATE_LIMITED: 'Too many tries at once. Wait a minute and try again.',
  NOT_FOUND: "We can't find that repo. Check the name, and that it's public.",
  PRIVATE_REPO: 'That repo is private. We can only read public repos.',
  EMPTY_REPO: 'That repo is empty, so there is nothing to teach yet.',
  REPO_BLOCKED: 'GitHub has blocked access to that repo.',
  NO_SOURCE_CODE: "We couldn't find any source code in that repo.",
  GITHUB_RATE_LIMITED: 'GitHub is limiting us right now. Try again in a few minutes.',
  GITHUB_ERROR: "GitHub didn't respond. Try again in a minute.",
}
const TOMORROW = ['TRY_TOMORROW', 'SITE_FULL'] // trying again today won't help
const messageFor = (code: string) => MESSAGES[code] ?? "Something went wrong and we couldn't build this course."

const primaryButton =
  'rounded-xl bg-dash-accent px-6 py-3 text-sm font-semibold text-dash-bg transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60'

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-md" role="status">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <div className="mt-3 space-y-5 text-sm leading-relaxed text-dash-secondary">{children}</div>
      </div>
    </div>
  )
}

export default function LearnPage() {
  const params = useParams<{ owner: string; repo: string }>()
  const repo = `${params.owner}/${params.repo}`
  const [state, setState] = useState<CourseState>({ status: 'loading' })
  // A finished update waits here, so the lesson doesn't change under the student.
  const [newer, setNewer] = useState<ReadyCourse | null>(null)
  const [notice, setNotice] = useState('')
  const [requesting, setRequesting] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  const autoStarted = useRef(false)

  const request = useCallback(async (update: boolean) => {
    setRequesting(true)
    setNotice('')
    posthog.capture('course_requested', { repo, update })
    const res = await fetch('/api/course', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: `https://github.com/${repo}`, update }),
    }).catch(() => null)
    const body = await res?.json().catch(() => null)
    setRequesting(false)
    if (res?.ok) return true
    const error = (body?.error as string) ?? 'UNKNOWN'
    posthog.capture('course_request_failed', { repo, error_code: error })
    if (error === 'NOT_SIGNED_IN') setState({ status: 'signed-out' })
    else if (update) setNotice(messageFor(error))
    else setState({ status: 'failed', error })
    return false
  }, [repo])

  const load = useCallback(async () => {
    const res = await fetch(`/api/course?repo=${encodeURIComponent(repo)}`).catch(() => null)
    if (res?.status === 401) return setState({ status: 'signed-out' })
    const body = res?.ok ? ((await res.json().catch(() => null)) as CourseState | null) : null
    if (!body) {
      // A missed poll isn't worth interrupting anyone for.
      return setState((now) => (now.status === 'loading' ? { status: 'failed', error: 'UNKNOWN' } : now))
    }

    // "Teach me" links here with ?start=1, so the student isn't asked twice.
    const url = new URL(window.location.href)
    if (body.status === 'none' && url.searchParams.has('start') && !autoStarted.current) {
      autoStarted.current = true
      if (await request(false)) setState({ status: 'building' })
      url.searchParams.delete('start')
      window.history.replaceState(null, '', url)
      return
    }
    setState((now) => {
      // Lessons are written side by side, so a slower one can report late. Never go backwards.
      if (now.status === 'building' && body.status === 'building') return (body.build?.percent ?? 0) >= (now.build?.percent ?? 0) ? body : now
      if (now.status !== 'ready' || body.status !== 'ready') return body
      if (now.courseId === body.courseId) return { ...now, updating: body.updating, outdated: body.outdated, build: body.build }
      return { ...now, updating: false, outdated: false }
    })
    if (body.status === 'ready') setNewer(body)
  }, [repo, request])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only sets state once the request returns
    void load()
  }, [load])

  const waiting = state.status === 'building' || (state.status === 'ready' && state.updating)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void load(), POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, load])

  const build = async () => {
    if (await request(false)) await load()
  }
  const update = async () => {
    if (await request(true)) await load()
  }

  const hasNewer = state.status === 'ready' && !!newer && newer.courseId !== state.courseId

  return (
    <main className="flex h-dvh flex-col bg-dash-bg text-dash-text">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-dash-line px-4 py-2.5 sm:px-6">
        <Link href="/profile?view=prep" className="flex items-center gap-2 text-sm font-medium text-dash-secondary transition hover:text-dash-text">
          <ArrowLeft className="h-4 w-4" /> Interview prep
        </Link>
        <div className="flex min-w-0 items-center gap-3 text-xs text-dash-secondary">
          {notice ? (
            <span role="alert" className="text-dash-error">{notice}</span>
          ) : hasNewer ? (
            <button type="button" onClick={() => setState(newer)} className="font-semibold text-dash-accent hover:brightness-110">New version ready. Open it</button>
          ) : state.status === 'ready' && state.updating ? (
            <span>Updating for your latest code… {state.build ? `${state.build.percent}%` : ''}</span>
          ) : state.status === 'ready' && state.outdated ? (
            <>
              <span className="hidden sm:inline">Your code has changed since this was made.</span>
              <button type="button" onClick={update} disabled={requesting} className="font-semibold text-dash-accent hover:brightness-110 disabled:opacity-60">Update course</button>
            </>
          ) : (
            <span className="truncate font-mono">{repo}</span>
          )}
        </div>
      </header>

      {state.status === 'loading' && <Panel title={requesting ? 'Starting your course…' : 'Loading…'}>{null}</Panel>}

      {state.status === 'signed-out' && (
        <Panel title="Sign in to learn this repo">
          <p>Your course and progress are saved to your account.</p>
          <button type="button" className={primaryButton} onClick={() => setShowAuth(true)}>Sign in</button>
        </Panel>
      )}

      {state.status === 'none' && (
        <Panel title="Could you explain this repo in an interview?">
          <p>We&apos;ll read the code in <span className="font-mono text-dash-text">{repo}</span> and turn it into short lessons with quizzes.</p>
          <button type="button" className={primaryButton} onClick={build} disabled={requesting}>{requesting ? 'Starting…' : 'Teach me'}</button>
        </Panel>
      )}

      {state.status === 'building' && (
        <Panel title="Building your course">
          <div>
            <div className="flex items-baseline justify-between gap-4 text-dash-text">
              <span>{state.build?.label ?? 'Getting your code from GitHub'}</span>
              <span className="tabular-nums font-semibold text-dash-accent">{state.build?.percent ?? 3}%</span>
            </div>
            <div role="progressbar" aria-label="Course progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.build?.percent ?? 3} className="mt-3 h-1.5 overflow-hidden rounded-full bg-dash-line">
              <div className="h-full rounded-full bg-dash-accent transition-[width] duration-1000 ease-out motion-reduce:transition-none" style={{ width: `${state.build?.percent ?? 3}%` }} />
            </div>
          </div>
          <p>This takes about two minutes. You can leave this page. The course will be waiting in Interview prep.</p>
        </Panel>
      )}

      {state.status === 'failed' && state.error === 'FREE_USED' && <ProPaywall repo={repo} />}

      {state.status === 'failed' && state.error !== 'FREE_USED' && (
        <Panel title={state.error === 'SITE_FULL' ? 'No more new courses today' : "We couldn't build this course"}>
          <p>{messageFor(state.error)}</p>
          {!TOMORROW.includes(state.error) && (
            <button type="button" className={primaryButton} onClick={build} disabled={requesting}>{requesting ? 'Starting…' : 'Try again'}</button>
          )}
        </Panel>
      )}

      {state.status === 'ready' && (
        <LessonFrame key={state.courseId} repo={repo} courseId={state.courseId} lesson={state.lesson} progress={state.progress} />
      )}

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onSuccess={() => { setShowAuth(false); setState({ status: 'loading' }); void load() }}
        />
      )}
    </main>
  )
}
