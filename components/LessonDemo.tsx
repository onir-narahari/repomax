'use client'

import { useState } from 'react'
import posthog from 'posthog-js'
import { panel } from '@/components/dashboard-styles'

const LINES = ['async function reply(chat, msg) {', '  await db.save(chat, msg)', '  const past = await db.load(chat)', '  return ai.ask(msg)', '}']
const BUG = 3
const ANSWERS = [0, 1, 2, 3] // the closing brace isn't a choice

/** One real kind of lesson card, playable: click the line with the bug. */
export default function LessonDemo({ place }: { place: 'home' | 'prep' | 'landing' }) {
  const compact = place === 'home'
  const [picked, setPicked] = useState<number | null>(null)
  const found = picked === BUG

  const pick = (line: number) => {
    if (found) return
    setPicked(line)
    posthog.capture('lesson_demo_answered', { correct: line === BUG, place })
  }

  const code = (
    <div className={`overflow-hidden rounded-lg bg-[#1E1E2E] text-left font-mono text-[#CDD6F4] ${compact ? 'w-full py-1.5 text-xs' : 'py-3 text-xs sm:text-sm'}`}>
      {LINES.map((line, i) => {
        const size = `block w-full whitespace-pre px-4 text-left ${compact ? 'h-7 leading-7' : 'h-11 leading-[44px] sm:px-5'}`
        if (!ANSWERS.includes(i)) return <span key={i} className={size}>{line}</span>
        const mark = picked !== i ? (found ? '' : 'hover:bg-white/10') : found ? 'bg-emerald-400/20' : 'bg-red-400/25'
        return (
          <button key={i} type="button" onClick={() => pick(i)} disabled={found} aria-pressed={picked === i} className={`${size} transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#C4B5FD] ${mark}`}>
            {line}
          </button>
        )
      })}
    </div>
  )

  if (compact) {
    return (
      <div className="flex h-full w-full flex-col justify-center gap-3">
        <p role="status" className="flex min-h-10 items-center justify-center text-balance text-sm font-medium leading-5 text-dash-text">
          {found ? 'Yes! The AI never sees the old messages.' : picked === null ? 'This AI chatbot forgets everything. Click the bug.' : 'Not that one. Try again.'}
        </p>
        {code}
      </div>
    )
  }

  return (
    <div className={`grid gap-6 p-5 sm:p-8 ${place === 'prep' ? 'lg:grid-cols-2 lg:gap-10' : ''} ${panel}`}>
      {code}
      <div className="flex flex-col justify-center">
        <p className="text-xl font-semibold leading-7 tracking-[-0.01em] text-dash-text">
          Your AI chatbot forgets what you just told it. Which line is the bug?
        </p>
        <div role="status" className={`mt-3 text-[15px] leading-6 text-dash-secondary ${place === 'landing' ? 'min-h-40 sm:min-h-[5.5rem]' : 'min-h-[7.5rem]'}`}>
          {found ? (
            <>
              <p><span className="font-semibold text-emerald-700">Found it.</span> It loads the past messages, then sends the AI only the new one.</p>
              <p className="mt-3"><span className="font-semibold text-dash-text">Say it in an interview:</span> &ldquo;The model doesn&apos;t remember past calls, so I send the saved messages with each new one.&rdquo;</p>
            </>
          ) : picked === null ? (
            <p>Click the line.</p>
          ) : (
            <p><span className="font-semibold text-dash-error">Not that one.</span> What does the AI actually get sent?</p>
          )}
        </div>
      </div>
    </div>
  )
}
