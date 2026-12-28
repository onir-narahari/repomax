'use client'

import { useEffect, useState } from 'react'
import posthog from 'posthog-js'
import { Check } from 'lucide-react'

const PRICE = '$19 a month'
const PERKS = ['15 new courses a month', 'Practice interviews on your own code', 'See which parts you still get wrong']

/**
 * Shown when a student asks for a second new course. Payments aren't built
 * yet, so the button counts who wanted to pay and says so: nobody is charged.
 */
export default function ProPaywall({ repo }: { repo: string }) {
  const [asked, setAsked] = useState(false)
  useEffect(() => { posthog.capture('paywall_viewed', { repo, price: PRICE }) }, [repo])

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[#1E2A3D] bg-[#0D111C] p-7">
        <h1 className="text-2xl font-bold tracking-tight">Get this project interview-ready</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9AA3B5]">
          You&apos;ve used your free course. Go Pro to learn <span className="break-all font-mono text-[#F5F3EA]">{repo.split('/')[1]}</span> before someone asks you about it.
        </p>
        <ul className="mt-6 space-y-3">
          {PERKS.map((perk) => (
            <li key={perk} className="flex items-center gap-3 text-sm"><Check className="h-4 w-4 shrink-0 text-[#F9A8D4]" aria-hidden />{perk}</li>
          ))}
        </ul>
        <div role="status" className="mt-7">
          {asked ? (
            <p className="text-sm leading-relaxed text-[#9AA3B5]">Pro isn&apos;t open yet, so you haven&apos;t been charged. We&apos;ve noted that you want it.</p>
          ) : (
            <button
              type="button"
              onClick={() => { posthog.capture('paywall_clicked', { repo, price: PRICE }); setAsked(true) }}
              className="w-full rounded-xl bg-[#F9A8D4] px-6 py-3 text-sm font-semibold text-[#070A12] transition hover:brightness-110"
            >
              Get Pro for {PRICE}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
