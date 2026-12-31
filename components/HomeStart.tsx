import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import LessonDemo from '@/components/LessonDemo'
import { ScoreRing, scoreColor } from '@/components/RepoScoreCard'
import { page, pageTitle, panel, primaryButton, secondaryButton } from '@/components/dashboard-styles'

const EXAMPLE_SCORE = 58
const visual = 'flex h-60 flex-col items-center justify-center rounded-lg bg-dash-hover px-3 text-center max-lg:hidden xl:px-6'
const caption = 'text-[13px] leading-5 text-dash-secondary'
const choice = `flex flex-col p-4 sm:p-6 ${panel}`
const title = 'text-2xl font-semibold leading-8 tracking-[-0.02em] text-dash-text lg:mt-6'
const text = 'mt-2 text-[15px] leading-6 text-dash-secondary'
const actions = 'mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 sm:mt-auto sm:pt-6'
const action = `max-sm:w-full ${primaryButton}`
const quick = `max-w-full max-sm:mt-2 max-sm:w-full sm:max-w-60 ${secondaryButton}`
const note = 'text-[13px] leading-5 text-dash-muted max-sm:mt-2 sm:flex sm:min-h-9 sm:items-center'

/** Home: one question, two equal choices, no scrolling. Everything else lives in the tabs. */
export default function HomeStart({ loading, latest, suggested, course, onPickRepo, onPrep }: {
  loading: boolean
  latest: { name: string; total: number } | null
  /** Their newest repo to score in one click. */
  suggested: { name: string; rescore: boolean; onScore: () => void } | null
  /** A course they haven't finished. */
  course: { name: string; href: string; started: boolean; onOpen: () => void } | null
  /** Opens their repo list. Left out when there is no list to show, so they paste a link instead. */
  onPickRepo?: () => void
  onPrep: () => void
}) {
  const total = latest?.total ?? EXAMPLE_SCORE
  const scoreLabel = <>Score a repo <ArrowRight className="h-4 w-4" aria-hidden /></>
  return (
    <div className={`flex min-h-full flex-col justify-center max-sm:justify-start ${page}`}>
      <h1 className={pageTitle}>What do you want to do?</h1>
      <div className="mt-4 grid gap-3 sm:mt-8 sm:gap-6 lg:grid-cols-2">
        <section className={choice}>
          <div className={visual}>
            {loading ? (
              <div role="status" aria-label="Loading your latest score" className="h-44 w-44 animate-pulse rounded-full bg-dash-line" />
            ) : (
              <>
                <ScoreRing total={total} color={scoreColor(total).ring} track="var(--color-dash-line)" hint="text-dash-secondary" />
                <p className={`mt-2 max-w-full truncate ${caption}`}>{latest ? latest.name : 'Example score'}</p>
              </>
            )}
          </div>
          <h2 className={title}>Score a repo</h2>
          <p className={text}>Recruiters judge your repo in 30 seconds. See what they&apos;d miss and what to fix first.</p>
          <div className={actions}>
            {onPickRepo
              ? <button type="button" onClick={onPickRepo} className={action}>{scoreLabel}</button>
              : <Link href="/generate" className={action}>{scoreLabel}</Link>}
            {suggested && (
              <button type="button" onClick={suggested.onScore} className={quick}>
                <span className="truncate">{suggested.rescore ? 'Rescore' : 'Score'} <span className="font-mono text-[13px]">{suggested.name}</span></span>
              </button>
            )}
            {!onPickRepo && <p className={note}>Any public GitHub repo.</p>}
          </div>
        </section>

        <section className={choice}>
          <div className={visual}>
            <LessonDemo place="home" />
          </div>
          <h2 className={title}>Prep for an interview</h2>
          <p className={text}>Learn how your own project works, and what an interviewer will ask about it.</p>
          <div className={actions}>
            <button type="button" onClick={onPrep} className={action}>Pick a project <ArrowRight className="h-4 w-4" aria-hidden /></button>
            {course && (
              <Link href={course.href} prefetch={false} onClick={course.onOpen} className={quick}>
                <span className="truncate">{course.started ? 'Continue' : 'Start'} <span className="font-mono text-[13px]">{course.name}</span></span>
              </Link>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
