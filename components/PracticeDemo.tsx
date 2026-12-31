'use client'

import { useEffect, useRef, useState } from 'react'
import posthog from 'posthog-js'
import { Check, Mic, X } from 'lucide-react'
import { focusRing, panel } from '@/components/dashboard-styles'

type Step = 'hidden' | 'answer' | 'feedback'
const NEXT: Record<Step, { to: Step; label: string }> = {
  hidden: { to: 'answer', label: "I'm ready" },
  answer: { to: 'feedback', label: 'See feedback' },
  feedback: { to: 'hidden', label: 'Again' },
}

/** A sample of test mode ("Test me") on the same chatbot the lesson explains: hidden question, spoken answer, feedback. */
export default function PracticeDemo() {
  const [step, setStep] = useState<Step>('hidden')
  const heading = useRef<HTMLHeadingElement>(null)

  const next = () => {
    setStep(NEXT[step].to)
    posthog.capture('practice_demo_clicked', { step: NEXT[step].to })
  }
  // The question has just appeared, so read it out to anyone who can't see it.
  useEffect(() => { if (step === 'answer') heading.current?.focus({ preventScroll: true }) }, [step])

  return (
    <div className={`flex h-full min-h-[20rem] sm:min-h-0 flex-col p-5 sm:p-6 ${panel}`}>
      <p className="flex items-center justify-between gap-4 text-sm leading-5 text-dash-secondary">
        <span>Question 1 of 3</span>
        {step === 'feedback' ? <span className="font-semibold text-dash-text">Shaky, 2 of 4</span> : <span className="font-mono">{step === 'hidden' ? '2:00' : '1:42'}</span>}
      </p>
      <h4
        ref={heading}
        tabIndex={-1}
        aria-hidden={step === 'hidden'}
        className={`mt-3 text-balance text-lg font-semibold leading-7 text-dash-text outline-none transition-[filter,opacity] duration-300 motion-reduce:transition-none sm:text-xl ${step === 'hidden' ? 'select-none opacity-60 blur-[8px]' : ''}`}
      >
        Walk me through how your chatbot remembers a conversation.
      </h4>

      <div role="status" className="mt-5 flex-1 border-t border-dash-line pt-5 text-[15px] leading-6">
        {step === 'hidden' && <p className="text-dash-secondary">Hidden until you&apos;re ready. Then you have two minutes to answer out loud.</p>}
        {step === 'answer' && (
          <div className="flex gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-dash-accent/10 text-dash-accent"><Mic className="h-4 w-4" aria-hidden /></span>
            <p className="text-dash-text">&ldquo;We save every message in the database, and the AI remembers the rest of the chat.&rdquo;</p>
          </div>
        )}
        {step === 'feedback' && (
          <ul className="space-y-3">
            <li className="flex gap-3 text-dash-text"><Check className="mt-1 h-4 w-4 shrink-0 text-dash-accent" aria-hidden />Right: every message is saved.</li>
            <li className="flex gap-3 text-dash-text"><X className="mt-1 h-4 w-4 shrink-0 text-dash-error" aria-hidden /><span>Not true in your code: the AI remembers nothing. <span className="font-mono text-[13px]">reply.ts</span> sends the whole chat every time.</span></li>
          </ul>
        )}
      </div>

      <button type="button" onClick={next} className={`mt-5 inline-flex h-11 items-center justify-center rounded-full sm:self-end bg-dash-accent px-5 text-sm font-semibold text-dash-bg transition-colors hover:bg-dash-accent-hover ${focusRing}`}>
        {NEXT[step].label}
      </button>
    </div>
  )
}
