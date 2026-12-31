'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'

/** What's done, what's happening now, and what's next. `active` past the end means all done. */
export default function BuildSteps({ steps, active }: { steps: Array<{ name: string; detail?: string }>; active: number }) {
  return (
    <>
      <ol className="space-y-4">
        {steps.map(({ name, detail }, i) => (
          <li key={name} aria-current={i === active ? 'step' : undefined} className="flex gap-3 text-[15px] leading-6">
            <span aria-hidden className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
              {i < active ? (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-dash-accent text-dash-bg"><Check className="h-3 w-3" strokeWidth={3} /></span>
              ) : i === active ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-dash-accent/25 border-t-dash-accent motion-reduce:animate-none" />
              ) : (
                <span className="h-5 w-5 rounded-full border-2 border-dash-line" />
              )}
            </span>
            <span className={`min-w-0 ${i === active ? 'font-semibold text-dash-text' : 'text-dash-secondary'}`}>
              {name}
              {i < active && <span className="sr-only"> (done)</span>}
              {detail && i <= active && <span className="block text-[13px] font-normal leading-5 text-dash-secondary">{detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p role="status" className="sr-only">{steps[active]?.name}</p>
    </>
  )
}

/** For waits the server can't report on: moves to the next step at each of these seconds, then stays on the last. */
export function useTimedStep(seconds: number[]) {
  const [step, setStep] = useState(0)
  const times = seconds.join()
  useEffect(() => {
    const timers = times.split(',').map((s, i) => setTimeout(() => setStep(i + 1), Number(s) * 1000))
    return () => timers.forEach(clearTimeout)
  }, [times])
  return step
}
