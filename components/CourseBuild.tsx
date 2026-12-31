'use client'

import { useEffect, useState } from 'react'
import { Check, FileCode } from 'lucide-react'
import BuildSteps from '@/components/BuildSteps'
import { panel } from '@/components/dashboard-styles'
import type { BuildProgress } from '@/lib/course-store'

// Where each step starts on the bar. Matches the reports in lib/inngest/generate-course.ts.
const STARTS = [0, 10, 28, 52, 76, 100]
const FILE_MS = 450
const LESSON_STATE = { writing: 'Writing', checking: 'Checking facts', done: 'Ready' }

const appear = 'animate-[fadeInUp_0.35s_ease-out_both] motion-reduce:animate-none'
const Bone = ({ className }: { className: string }) => <span aria-hidden className={`block h-2.5 animate-pulse rounded-full bg-dash-line motion-reduce:animate-none ${className}`} />

/** Reports are many seconds apart, so keep the bar moving gently towards the next one. Never backwards, never past it. */
function useMovingPercent(percent: number) {
  const [shown, setShown] = useState(percent)
  useEffect(() => {
    const ceiling = (STARTS.find((s) => s > percent) ?? 100) - 1
    const timer = setInterval(() => setShown((now) => Math.max(now, percent) + Math.max(0, ceiling - Math.max(now, percent)) * 0.04), 1000)
    return () => clearInterval(timer)
  }, [percent])
  return Math.floor(Math.max(shown, percent))
}

function Files({ files }: { files: string[] }) {
  const [count, setCount] = useState(1)
  useEffect(() => {
    if (count >= files.length) return
    const timer = setTimeout(() => setCount(count + 1), FILE_MS)
    return () => clearTimeout(timer)
  }, [count, files.length])
  return (
    <ul className="space-y-1">
      {files.slice(Math.max(0, count - 9), count).map((path) => (
        <li key={path} className={`flex h-8 items-center gap-3 font-mono text-[13px] text-dash-secondary ${appear}`}>
          <FileCode className="h-4 w-4 shrink-0 text-dash-accent" aria-hidden />
          <span className="truncate">{path}</span>
        </li>
      ))}
    </ul>
  )
}

/** The course taking shape: their files, then what we learned about the project, then the lessons being written. */
function Preview({ build }: { build: BuildProgress | null }) {
  if (build?.lessons?.length) {
    return (
      <>
        <h2 className="text-lg font-semibold leading-7 text-dash-text">Your lessons</h2>
        <ol className="mt-3 space-y-2.5">
          {build.lessons.map(({ title, state }, i) => (
            <li key={i} style={{ animationDelay: `${i * 120}ms` }} className={`rounded-lg border p-3.5 transition-colors duration-500 ${appear} ${state === 'done' ? 'border-dash-accent/40 bg-dash-accent/5' : 'border-dash-line'}`}>
              <span className="flex items-start justify-between gap-4">
                <span className="min-w-0 break-words text-[15px] font-medium leading-6 text-dash-text">{i + 1}. {title}</span>
                {state && (
                  <span className={`flex shrink-0 items-center gap-1 text-[13px] leading-6 ${state === 'done' ? 'font-semibold text-dash-accent' : 'text-dash-secondary'}`}>
                    {state === 'done' && <Check className="h-3.5 w-3.5" aria-hidden />}{LESSON_STATE[state]}
                  </span>
                )}
              </span>
              {state === 'writing' && <span className="mt-2.5 block space-y-2"><Bone className="w-11/12" /><Bone className="w-2/3" /></span>}
            </li>
          ))}
        </ol>
      </>
    )
  }
  if (build?.about) {
    return (
      <>
        <h2 className="text-lg font-semibold leading-7 text-dash-text">Here&apos;s what we found</h2>
        <p className={`mt-1 text-[15px] leading-6 text-dash-secondary ${appear}`}>{build.about.does}</p>
        <ul className="mt-4 divide-y divide-dash-line border-t border-dash-line">
          {build.about.parts.map(({ name, job }, i) => (
            <li key={name} style={{ animationDelay: `${400 + i * 700}ms` }} className={`py-2.5 text-sm leading-6 ${appear}`}>
              <span className="font-medium text-dash-text">{name}</span>
              <span className="block text-dash-secondary">{job}</span>
            </li>
          ))}
        </ul>
      </>
    )
  }
  return (
    <>
      <h2 className="mb-3 text-lg font-semibold leading-7 text-dash-text">Your code</h2>
      {build?.files?.length ? <Files files={build.files} /> : <div className="space-y-5 py-2"><Bone className="w-1/2" /><Bone className="w-2/3" /><Bone className="w-2/5" /><Bone className="w-3/5" /></div>}
    </>
  )
}

/** The wait for a new course, about two minutes. Everything in it is about the student's own project. */
export default function CourseBuild({ repo, build }: { repo: string; build: BuildProgress | null }) {
  const percent = useMovingPercent(build?.percent ?? 1)
  const lessons = build?.lessons ?? []
  const written = lessons.filter((l) => l.state === 'checking' || l.state === 'done').length
  const checked = lessons.filter((l) => l.state === 'done').length
  const at = build?.percent ?? 0
  // Lessons are written side by side, so count them instead of going by the bar.
  const active = at < 52 ? STARTS.findIndex((s) => s > at) - 1 : written < lessons.length ? 3 : 4

  return (
    <div role="region" aria-label="Course progress details" tabIndex={0} className="flex-1 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dash-accent">
      <div className="mx-auto grid w-full max-w-5xl gap-8 px-5 py-8 sm:px-8 sm:py-12 lg:grid-cols-[2fr_3fr] lg:gap-14 lg:py-20">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">Building your course</h1>
          <p className="mt-2 text-[15px] leading-6 text-dash-secondary">About two minutes. You can leave, and it will be waiting in Interview Prep.</p>
          <div className="mb-7 mt-6 flex items-center gap-4">
            <div role="progressbar" aria-label="Course progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 flex-1 overflow-hidden rounded-full bg-dash-line">
              <div className="h-full rounded-full bg-dash-accent transition-[width] duration-1000 ease-linear motion-reduce:transition-none" style={{ width: `${percent}%` }} />
            </div>
            <span className="w-10 text-right text-sm font-semibold tabular-nums text-dash-accent">{percent}%</span>
          </div>
          <BuildSteps
            active={active}
            steps={[
              { name: 'Read your code', detail: build?.fileCount ? `${build.fileCount} ${build.fileCount === 1 ? 'file' : 'files'}` : undefined },
              { name: 'Work out how it fits together' },
              { name: 'Plan your lessons', detail: lessons.length ? `${lessons.length} lessons` : undefined },
              { name: 'Write each lesson', detail: at >= 52 ? `${written} of ${lessons.length} written` : undefined },
              { name: 'Check the facts against your code', detail: `${checked} of ${lessons.length} checked` },
            ]}
          />
        </div>

        <div className={`flex min-h-[24rem] min-w-0 flex-col self-start overflow-hidden ${panel}`}>
          <p className="truncate border-b border-dash-line px-5 py-3 font-mono text-xs leading-5 text-dash-secondary">{repo}</p>
          <div className="flex-1 p-5 sm:p-6"><Preview build={build} /></div>
        </div>
      </div>
    </div>
  )
}
