'use client'

import { useState } from 'react'
import posthog from 'posthog-js'
import { ArrowRight } from 'lucide-react'
import { focusRing, panel } from '@/components/dashboard-styles'

const LINES = ['async function reply(chat, msg) {', '  await db.save(chat, msg)', '  const past = await db.load(chat)', '  return ai.ask([...past, msg])', '}']

/** One idea at a time: the line it's about, then what it does in plain words. The last one is the interview answer. */
const STEPS = [
  { line: 1, title: 'Save the message', text: "Now it's still there after a refresh." },
  { line: 2, title: 'Load the whole chat', text: 'Everything said so far comes back.' },
  { line: 3, title: 'Send all of it to the AI', text: "The AI remembers nothing, so your code has to remind it." },
  { line: null, title: 'Now say it in an interview', text: '“The model has no memory, so I send the saved chat every time.”' },
]

/** A short lesson, playable: walks through a chatbot's code line by line. */
export default function LessonDemo({ place }: { place: 'home' | 'prep' | 'landing' }) {
  const compact = place === 'home'
  const [step, setStep] = useState(0)
  const { line, title, text } = STEPS[step]
  const last = step === STEPS.length - 1

  const next = () => {
    const to = last ? 0 : step + 1
    setStep(to)
    posthog.capture('lesson_demo_stepped', { step: to + 1, place })
  }

  return (
    <div className={`flex h-full w-full flex-col text-left ${compact ? 'justify-center gap-2' : `overflow-hidden ${panel} ${place === 'prep' ? 'lg:flex-row' : ''}`}`}>
      <div className={`bg-[#1E1E2E] font-mono text-[#CDD6F4] ${compact ? 'rounded-lg py-1.5 text-xs' : `py-4 text-xs sm:text-sm ${place === 'prep' ? 'lg:flex-1 lg:py-6' : ''}`}`}>
        {LINES.map((code, i) => (
          <span
            key={i}
            className={`block whitespace-pre border-l-[3px] transition-[background-color,opacity] duration-300 motion-reduce:transition-none ${compact ? 'h-6 px-3 leading-6' : 'h-8 px-4 leading-8 sm:px-5'} ${i === line ? 'border-[#A78BFA] bg-[#A78BFA]/25' : 'border-transparent'} ${line !== null && i !== line ? 'opacity-60' : ''}`}
          >
            {code}
          </span>
        ))}
      </div>

      <div className={`flex justify-between ${compact ? 'min-h-[4.25rem] items-end gap-4' : `flex-1 flex-col gap-4 sm:flex-row sm:items-end p-5 sm:p-6 ${place === 'prep' ? 'lg:p-8' : ''}`}`}>
        <div role="status" className={`self-start ${compact ? 'min-w-0' : 'min-h-20'}`}>
          <p className={`font-semibold text-dash-text ${compact ? 'text-sm leading-5' : 'text-lg leading-7'}`}>{title}</p>
          <p className={`text-dash-secondary ${compact ? 'text-[13px] leading-5' : 'mt-1 text-[15px] leading-6'}`}>{text}</p>
        </div>
        <button
          type="button"
          onClick={next}
          className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-semibold transition-colors ${place === 'landing' ? 'bg-dash-accent text-dash-bg hover:bg-dash-accent-hover' : 'border border-dash-control bg-dash-surface text-dash-text hover:bg-dash-hover'} ${compact ? 'h-9 px-3.5 text-[13px]' : 'h-11 px-5 text-sm'} ${focusRing}`}
        >
          {last ? 'Again' : 'Next'} {!last && <ArrowRight className="h-3.5 w-3.5" aria-hidden />}
          <span className="sr-only">, step {step + 1} of {STEPS.length}</span>
        </button>
      </div>
    </div>
  )
}
