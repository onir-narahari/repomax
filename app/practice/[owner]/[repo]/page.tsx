'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import posthog from 'posthog-js'
import { ArrowLeft } from 'lucide-react'
import AuthModal from '@/components/AuthModal'
import BuildSteps, { useTimedStep } from '@/components/BuildSteps'
import PracticeQuestion from '@/components/PracticeQuestion'
import PracticeResults from '@/components/PracticeResults'
import ProPaywall from '@/components/ProPaywall'
import { focusRing, lead, pageTitle, primaryButton, secondaryButton, textButton } from '@/components/dashboard-styles'
import type { Allowance, PracticeView } from '@/lib/practice-store'

const POLL_MS = 3_000

const MESSAGES: Record<string, string> = {
  TRY_TOMORROW: "This didn't work a few times today. Try again tomorrow.",
  SITE_FULL: "We've hit today's limit for practices across RepoMax. Try again tomorrow.",
  RATE_LIMITED: 'Too many tries at once. Wait a minute and try again.',
  NOT_FOUND: "We can't find that repo. Check the name, and that it's public.",
  PRIVATE_REPO: 'That repo is private. We can only read public repos.',
  EMPTY_REPO: 'That repo is empty, so there is nothing to ask about yet.',
  REPO_BLOCKED: 'GitHub has blocked access to that repo.',
  NO_SOURCE_CODE: "We couldn't find any source code in that repo.",
  GITHUB_RATE_LIMITED: 'GitHub is limiting us right now. Try again in a few minutes.',
  GITHUB_ERROR: "GitHub didn't respond. Try again in a minute.",
}

type Phase = 'loading' | 'signed-out' | 'load-failed' | 'open'
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null)
  const data = await res?.json().catch(() => null)
  if (res?.ok && data?.practice) return data.practice as PracticeView
  return (data?.error as string) ?? 'UNKNOWN'
}

const RULES = (
  <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-6 text-dash-secondary">
    <li>Each question stays hidden until you&apos;re ready.</li>
    <li>Then you have two minutes to speak or type. You get two tries.</li>
    <li>At the end you see your score and what you missed.</li>
  </ul>
)

function Writing() {
  const step = useTimedStep([4, 9])
  return (
    <>
      <h1 className={pageTitle}>Setting up your interview</h1>
      <p className={lead}>Three questions about your project. This usually takes about 15 seconds.</p>
      <div className="mt-8"><BuildSteps active={step} steps={[{ name: 'Read your code' }, { name: 'Pick what an interviewer would ask' }, { name: 'Write your three questions' }]} /></div>
      <h2 className="mb-3 mt-10 border-t border-dash-line pt-8 text-lg font-semibold leading-7">How it works</h2>
      {RULES}
    </>
  )
}

function Grading() {
  const step = useTimedStep([3, 8])
  return (
    <>
      <h1 className={pageTitle}>Grading your answers</h1>
      <div className="mt-8"><BuildSteps active={step} steps={[{ name: 'Read what you said' }, { name: 'Check it against your code' }, { name: 'Write your feedback' }]} /></div>
    </>
  )
}

export default function PracticePage() {
  const params = useParams<{ owner: string; repo: string }>()
  const repo = `${params.owner}/${params.repo}`
  const [phase, setPhase] = useState<Phase>('loading')
  const [practice, setPractice] = useState<PracticeView | null>(null)
  const [allowance, setAllowance] = useState<Allowance>({ nextAt: null, usedOn: null })
  const [current, setCurrent] = useState(0) // question on screen; past the last one means grading
  const [busy, setBusy] = useState<'starting' | 'grading' | null>(null)
  const [error, setError] = useState('')
  const [showAuth, setShowAuth] = useState(false)
  const [showPro, setShowPro] = useState(false)

  const show = useCallback((p: PracticeView | null) => {
    setPractice(p)
    if (!p) return
    const next = p.answers.findIndex((a) => a === null)
    setCurrent(next === -1 ? p.questions.length : next)
  }, [])

  const load = useCallback(async () => {
    const res = await fetch(`/api/practice?repo=${encodeURIComponent(repo)}`).catch(() => null)
    if (res?.status === 401) { setPhase('signed-out'); return null }
    const body = res?.ok ? ((await res.json().catch(() => null)) as ({ practice: PracticeView | null } & Allowance) | null) : null
    if (!body) { setPhase((now) => (now === 'loading' ? 'load-failed' : now)); return null } // a missed poll isn't worth interrupting anyone for
    show(body.practice)
    setAllowance({ nextAt: body.nextAt, usedOn: body.usedOn })
    setPhase('open')
    return body
  }, [repo, show])

  const start = useCallback(async () => {
    setBusy('starting')
    setError('')
    posthog.capture('practice_requested', { repo })
    const made = await post('/api/practice', { repoUrl: `https://github.com/${repo}` })
    setBusy(null)
    if (typeof made !== 'string') return show(made)
    posthog.capture('practice_request_failed', { repo, error_code: made })
    if (made === 'NOT_SIGNED_IN') return setPhase('signed-out')
    if (made === 'WEEKLY_USED') return void load()
    // No answer from the server: the questions may still be on their way, so look.
    if (made === 'UNKNOWN') {
      setError('We lost the connection. Try again.')
      return void load()
    }
    setError(MESSAGES[made] ?? "Something went wrong and we couldn't write your questions. This try doesn't count.")
  }, [repo, show, load])

  const open = useCallback(async () => {
    const body = await load()
    // "Test me" links here with ?start=1, so the student isn't asked twice.
    const url = new URL(window.location.href)
    if (!body || !url.searchParams.has('start')) return
    url.searchParams.delete('start')
    window.history.replaceState(null, '', url)
    if (!body.practice && !body.nextAt) await start()
  }, [load, start])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only sets state once the request returns
    void open()
  }, [open])

  // Reopened while the questions or the grade were still being made.
  const waiting = !busy && (practice?.status === 'writing' || practice?.status === 'grading')
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void load(), POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, load])

  const grade = async (id: string) => {
    setBusy('grading')
    setError('')
    const graded = await post(`/api/practice/${id}/grade`)
    setBusy(null)
    if (typeof graded !== 'string') {
      posthog.capture('practice_graded', { repo, scores: graded.grade?.answers.map((a) => a.score) })
      show(graded)
      window.scrollTo(0, 0)
      return void load() // for the date of the next free one
    }
    posthog.capture('practice_grade_failed', { repo, error_code: graded })
    if (graded === 'NOT_OPEN') return void load()
    setError("We couldn't grade your answers. They're saved, so try again.")
  }

  const next = () => {
    if (!practice) return
    setCurrent(current + 1)
    if (current + 1 >= practice.questions.length) void grade(practice.id)
  }

  const openPro = () => { setShowPro(true); window.scrollTo(0, 0) }
  const again = allowance.nextAt ? (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <p>Your next free practice opens on {day(allowance.nextAt)}.</p>
      <button type="button" onClick={openPro} className={textButton}>Practice again now</button>
    </div>
  ) : (
    <button type="button" onClick={start} disabled={busy !== null} className={secondaryButton}>Practice again with new questions</button>
  )

  if (showPro) return (
    <main className="flex min-h-dvh flex-col bg-dash-bg text-dash-text">
      <ProPaywall repo={repo} from="practice" onClose={() => setShowPro(false)} />
    </main>
  )

  const status = busy === 'starting' || practice?.status === 'writing' ? 'writing' : busy === 'grading' || practice?.status === 'grading' ? 'grading' : practice?.status

  return (
    <main className="min-h-dvh bg-dash-bg text-dash-text">
      <header className="flex items-center justify-between gap-4 border-b border-dash-line px-5 py-3 sm:px-8">
        <Link href="/profile?view=prep" className={`flex min-h-9 shrink-0 items-center gap-2 rounded text-sm font-medium text-dash-secondary transition-colors hover:text-dash-text ${focusRing}`}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Interview Prep
        </Link>
        <span className="truncate font-mono text-xs text-dash-muted">{repo}</span>
      </header>

      <div className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-14">
        {phase === 'loading' && <p role="status" className={lead}>Loading…</p>}

        {phase === 'load-failed' && (
          <>
            <h1 className={pageTitle}>We couldn&apos;t load this page</h1>
            <button type="button" onClick={() => { setPhase('loading'); void open() }} className={`mt-7 ${primaryButton}`}>Try again</button>
          </>
        )}

        {phase === 'signed-out' && (
          <>
            <h1 className={pageTitle}>Sign in to practice</h1>
            <p className={lead}>Your answers and grade are saved to your account.</p>
            <button type="button" onClick={() => setShowAuth(true)} className={`mt-7 ${primaryButton}`}>Sign in</button>
          </>
        )}

        {phase === 'open' && status === 'writing' && <Writing />}

        {phase === 'open' && status === 'grading' && <Grading />}

        {phase === 'open' && !status && (allowance.nextAt ? (
          <>
            <h1 className={pageTitle}>You&apos;ve used this week&apos;s practice</h1>
            <p className={lead}>Your next free one opens on {day(allowance.nextAt)}. Until then, learn how this project works.</p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link href={`/learn/${repo}?start=1`} prefetch={false} className={primaryButton}>Learn this repo</Link>
              {allowance.usedOn && <Link href={`/practice/${allowance.usedOn}`} prefetch={false} className={`${secondaryButton} sm:h-13 sm:px-6`}>Open this week&apos;s practice</Link>}
            </div>
            <button type="button" onClick={openPro} className={`mt-4 ${textButton}`}>Practice this one now</button>
          </>
        ) : (
          <>
            <h1 className={pageTitle}>Can you explain this project?</h1>
            <p className={lead}>Three questions an interviewer could ask about <span className="break-words font-mono text-dash-text">{repo}</span>, one at a time.</p>
            <div className="mt-6">{RULES}</div>
            {error && <p role="alert" className="mt-6 text-[15px] leading-6 text-dash-error">{error}</p>}
            <button type="button" onClick={start} className={`mt-8 w-full sm:w-auto ${primaryButton}`}>{error ? 'Try again' : 'Start practice'}</button>
          </>
        ))}

        {phase === 'open' && status === 'ready' && practice && (current < practice.questions.length ? (
          <PracticeQuestion
            key={`${practice.id}-${current}`}
            practiceId={practice.id}
            number={current + 1}
            total={practice.questions.length}
            question={practice.questions[current]}
            saved={practice.answers[current]}
            onSaved={(answer) => setPractice((p) => p && { ...p, answers: p.answers.map((a, i) => (i === current ? answer : a)) })}
            onNext={next}
          />
        ) : (
          <>
            <h1 className={pageTitle}>That&apos;s all three</h1>
            {error ? <p role="alert" className="mt-2 text-[15px] leading-6 text-dash-error">{error}</p> : <p className={lead}>Ready to see how you did?</p>}
            <button type="button" onClick={() => void grade(practice.id)} className={`mt-7 ${primaryButton}`}>See my score</button>
          </>
        ))}

        {phase === 'open' && status === 'graded' && practice?.grade && (
          <>
            {error && <p role="alert" className="mb-6 text-[15px] leading-6 text-dash-error">{error}</p>}
            <PracticeResults repo={repo} practice={practice}>{again}</PracticeResults>
          </>
        )}
      </div>

      {showAuth && <AuthModal onClose={() => setShowAuth(false)} onSuccess={() => { setShowAuth(false); setPhase('loading'); void open() }} />}
    </main>
  )
}
