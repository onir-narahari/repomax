'use client'

import { useEffect, useRef, useState } from 'react'
import posthog from 'posthog-js'
import { Check, X } from 'lucide-react'
import { panel, primaryButton, textButton } from '@/components/dashboard-styles'

type Step = 'hidden' | 'answer' | 'feedback'
const small = 'text-[13px] leading-5 text-dash-secondary'

/** A sample of test mode ("Test me"), with the same hidden question, labels and feedback as the real one. */
export default function PracticeDemo() {
  const [step, setStep] = useState<Step>('hidden')
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)

  // The button that was clicked is gone after each step, so keep keyboard users in the card.
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true })
  }, [step])

  const go = (next: Step) => {
    moved.current = true
    setStep(next)
    posthog.capture('practice_demo_clicked', { step: next })
  }

  return (
    <div className={`flex min-h-[27rem] flex-col p-5 sm:p-8 ${panel}`}>
      <p className="flex items-center justify-between gap-4 text-sm leading-5 text-dash-secondary">
        <span className="font-semibold text-dash-text">Question 1 of 3</span>
        {step === 'feedback' ? (
          <span className="flex items-center gap-3">
            <span className="flex w-20 gap-1" aria-hidden>
              {[1, 2, 3, 4].map((n) => <span key={n} className={`h-1.5 flex-1 rounded-full ${n <= 2 ? 'bg-dash-accent' : 'bg-dash-line'}`} />)}
            </span>
            <span className="font-medium text-dash-text">Shaky<span className="sr-only">, 2 of 4</span></span>
          </span>
        ) : (
          <span className="font-mono text-dash-muted">2:00</span>
        )}
      </p>

      <h4
        ref={heading}
        tabIndex={-1}
        aria-hidden={step === 'hidden'}
        className={`mt-5 text-balance text-xl font-semibold leading-7 tracking-[-0.01em] text-dash-text outline-none transition-[filter,opacity] duration-300 motion-reduce:transition-none ${step === 'hidden' ? 'select-none opacity-60 blur-[8px]' : ''}`}
      >
        How does your chatbot remember a conversation?
      </h4>

      {step === 'hidden' && (
        <>
          <p className="mt-6 border-t border-dash-line pt-5 text-[15px] leading-6 text-dash-secondary">The question stays hidden until you&apos;re ready.</p>
          <ul className="mt-4 space-y-2 text-[15px] leading-6 text-dash-text">
            {['Say your answer out loud, or type it', 'Two minutes, two tries', 'See what you got wrong and what you missed'].map((line) => (
              <li key={line} className="flex gap-3"><Check className="mt-1 h-4 w-4 shrink-0 text-dash-accent" aria-hidden />{line}</li>
            ))}
          </ul>
          <div className="mt-auto pt-6">
            <button type="button" onClick={() => go('answer')} className={`w-full sm:w-auto ${primaryButton}`}>I&apos;m ready</button>
          </div>
        </>
      )}

      {step === 'answer' && (
        <>
          <div className="mt-6 border-t border-dash-line pt-5">
            <p className={small}>A sample answer</p>
            <p className="mt-2 text-[15px] leading-6 text-dash-text">&ldquo;Every message is saved to the database. When you send a new one, we load the old messages and send the AI the whole conversation.&rdquo;</p>
          </div>
          <div className="mt-auto pt-6">
            <button type="button" onClick={() => go('feedback')} className={`w-full sm:w-auto ${primaryButton}`}>See the feedback</button>
          </div>
        </>
      )}

      {step === 'feedback' && (
        <>
          <div className="mt-5 border-l-2 border-dash-error pl-4">
            <p className="text-[13px] font-medium leading-5 text-dash-error">This isn&apos;t true in your code</p>
            <p className="mt-1.5 text-[15px] leading-6 text-dash-secondary">You said: &ldquo;send the AI the whole conversation&rdquo;</p>
            <p className="text-[15px] leading-6 text-dash-text">The old messages are loaded, but only the new one is sent.</p>
            <p className="mt-1 font-mono text-[13px] leading-5 text-dash-muted">src/chat/reply.ts</p>
          </div>
          <p className={`mt-5 ${small}`}>What a strong answer covers</p>
          <ul className="mt-2 space-y-2 text-[15px] leading-6">
            <li className="flex gap-3 text-dash-text"><Check className="mt-1 h-4 w-4 shrink-0 text-dash-accent" aria-hidden /><span><span className="sr-only">You said this: </span>Messages are saved in the database</span></li>
            <li className="flex gap-3 text-dash-secondary"><X className="mt-1 h-4 w-4 shrink-0 text-dash-muted" aria-hidden /><span><span className="sr-only">You missed this: </span>The old messages have to be sent every time</span></li>
          </ul>
          <button type="button" onClick={() => go('hidden')} className={`mt-auto self-start pt-4 ${textButton}`}>Start over</button>
        </>
      )}
    </div>
  )
}
