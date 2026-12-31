import Link from 'next/link'
import posthog from 'posthog-js'
import { ArrowRight, Check, ChevronDown, Minus, X } from 'lucide-react'
import { focusRing, lead, pageTitle, panel, secondaryButton } from '@/components/dashboard-styles'
import type { AnswerGrade } from '@/lib/practice'
import type { PracticeView } from '@/lib/practice-store'

const LABELS = { 1: 'Not there yet', 2: 'Shaky', 3: 'Good', 4: 'Strong' } as const
const MADE = {
  yes: { Icon: Check, color: 'text-dash-accent', word: 'You said this' },
  partly: { Icon: Minus, color: 'text-dash-secondary', word: 'You partly said this' },
  no: { Icon: X, color: 'text-dash-muted', word: 'You missed this' },
}
const small = 'text-[13px] leading-5 text-dash-secondary'
const body = 'mt-1.5 text-[15px] leading-6 text-dash-text'
const summaryRow = `cursor-pointer list-none rounded-xl [&::-webkit-details-marker]:hidden ${focusRing}`

function verdict(average: number): string {
  if (average >= 3.5) return 'You can defend this project'
  if (average >= 2.5) return "You're close"
  return "You couldn't defend this project yet"
}

function ScoreBar({ score }: { score: number }) {
  return (
    <span className="flex w-20 gap-1" aria-hidden>
      {[1, 2, 3, 4].map((n) => <span key={n} className={`h-1.5 flex-1 rounded-full ${n <= score ? 'bg-dash-accent' : 'bg-dash-line'}`} />)}
    </span>
  )
}

function Feedback({ a, said }: { a: AnswerGrade; said: string | null }) {
  return (
    <div className="border-t border-dash-line px-5 pb-6 pt-5 sm:px-6">
      {a.falseClaims.length > 0 && (
        <div className="mb-6 border-l-2 border-dash-error pl-4">
          <h3 className="text-[13px] font-medium leading-5 text-dash-error">This isn&apos;t true in your code</h3>
          {a.falseClaims.map((c, n) => (
            <div key={n} className="mt-2">
              <p className="text-[15px] leading-6 text-dash-secondary">You said: “{c.said}”</p>
              <p className="text-[15px] leading-6 text-dash-text">{c.actually}</p>
              <p className="mt-1 break-all font-mono text-[13px] leading-5 text-dash-muted">{c.path}</p>
            </div>
          ))}
        </div>
      )}

      <h3 className={small}>What a strong answer covers</h3>
      <ul className="mt-2 space-y-3">
        {a.points.map((p, n) => {
          const { Icon, color, word } = MADE[p.made]
          return (
            <li key={n} className="flex gap-3">
              <Icon className={`mt-1 h-4 w-4 shrink-0 ${color}`} aria-hidden />
              <div className="min-w-0">
                <p className={`text-[15px] leading-6 ${p.made === 'yes' ? 'text-dash-text' : 'text-dash-secondary'}`}><span className="sr-only">{word}: </span>{p.point}</p>
                {p.made !== 'yes' && <p className="break-all font-mono text-[13px] leading-5 text-dash-muted">{p.path}</p>}
              </div>
            </li>
          )
        })}
      </ul>

      {a.good && <><h3 className={`mt-6 ${small}`}>What worked</h3><p className={body}>{a.good}</p></>}
      <h3 className={`mt-6 ${small}`}>{a.score === 4 ? 'To make it even better' : 'Fix this first'}</h3>
      <p className={body}>{a.improve}</p>
      {a.strongerAnswer && <><h3 className={`mt-6 ${small}`}>A stronger answer</h3><p className={body}>{a.strongerAnswer}</p></>}

      {said && (
        <details className="mt-6">
          <summary className={`w-fit cursor-pointer rounded py-1.5 text-sm font-medium text-dash-secondary hover:text-dash-text ${focusRing}`}>What you said</summary>
          <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-[15px] leading-6 text-dash-secondary">{said}</p>
        </details>
      )}
    </div>
  )
}

/** The score, then each question in order. The weakest one starts open, because that's the one to read. */
export default function PracticeResults({ repo, practice, children }: { repo: string; practice: PracticeView; children: React.ReactNode }) {
  const { answers, summary } = practice.grade!
  const total = answers.reduce((sum, a) => sum + a.score, 0)
  const weakest = answers.findIndex((a) => a.score === Math.min(...answers.map((x) => x.score)))
  return (
    <div>
      <p className="text-sm leading-5 text-dash-secondary"><span className="font-semibold text-dash-text">{total}</span> of {answers.length * 4} points</p>
      <h1 className={`mt-2 ${pageTitle}`}>{verdict(total / answers.length)}</h1>
      <p className={lead}>{summary}</p>

      <ol className="mt-8 space-y-3">
        {answers.map((a, i) => (
          <li key={i}>
            <details open={i === weakest} className={`group ${panel}`}>
              <summary className={`${summaryRow} p-5 sm:px-6`}>
                <span className="flex items-center justify-between gap-4">
                  <span className={small}>Question {i + 1}</span>
                  <span className="flex shrink-0 items-center gap-3">
                    <ScoreBar score={a.score} />
                    <span className="text-sm font-medium text-dash-text">{LABELS[a.score]}<span className="sr-only">, {a.score} of 4</span></span>
                    <ChevronDown className="h-4 w-4 text-dash-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
                  </span>
                </span>
                <h2 className="mt-2 text-base font-semibold leading-6 tracking-[-0.01em] text-dash-text">{practice.questions[i]}</h2>
              </summary>
              <Feedback a={a} said={practice.answers[i]} />
            </details>
          </li>
        ))}
      </ol>

      <div className="mt-8 flex flex-col gap-4 border-t border-dash-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[15px] leading-6 text-dash-secondary">Want to answer these better? Learn how this project works.</p>
        {/* ?start=1 begins the course if there isn't one yet. */}
        <Link href={`/learn/${repo}?start=1`} prefetch={false} onClick={() => posthog.capture('practice_learn_clicked', { repo })} className={secondaryButton}>
          Learn this repo <ArrowRight className="h-3.5 w-3.5 text-dash-accent" aria-hidden />
        </Link>
      </div>
      <div className="mt-4 text-sm leading-6 text-dash-muted">{children}</div>
    </div>
  )
}
