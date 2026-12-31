'use client'

import { useEffect, useState } from 'react'
import posthog from 'posthog-js'
import { Check } from 'lucide-react'
import { primaryButton, textButton } from '@/components/dashboard-styles'
import { createClient } from '@/lib/supabase'

const PRICE = '$19 a month'
const PERKS = ['15 new courses a month', 'More practice interviews every week', 'See which parts you still get wrong']

const OFFER = {
  course: { title: 'Get this project interview-ready', used: "You've used your free course.", pitch: 'learn' },
  practice: { title: 'Keep practicing this week', used: "You've used this week's free practice.", pitch: 'practice' },
}

/**
 * Shown when a student wants more than the free course or weekly practice.
 * Payments aren't built yet, so the button counts who wanted to pay and says
 * so: nobody is charged. Asking for the email saves `pro_waitlist` on their
 * account (auth.users.raw_user_meta_data).
 */
export default function ProPaywall({ repo, from = 'course', onClose }: { repo: string; from?: keyof typeof OFFER; onClose?: () => void }) {
  const [asked, setAsked] = useState(false)
  const [email, setEmail] = useState<'idle' | 'saving' | 'failed' | 'saved'>('idle')
  const { title, used, pitch } = OFFER[from]
  useEffect(() => { posthog.capture('paywall_viewed', { repo, price: PRICE, from }) }, [repo, from])

  const joinWaitlist = async () => {
    setEmail('saving')
    const { error } = await createClient().auth.updateUser({ data: { pro_waitlist: { at: new Date().toISOString(), price: PRICE, from } } }).catch((error: unknown) => ({ error }))
    if (error) return setEmail('failed')
    posthog.capture('pro_waitlist_joined', { repo, price: PRICE, from })
    setEmail('saved')
  }

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-2xl border border-dash-line bg-dash-surface p-7">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-dash-secondary">
          {used} Go Pro to {pitch} <span className="break-words font-mono text-dash-text">{repo.split('/')[1]}</span> before someone asks you about it.
        </p>
        <ul className="mt-6 space-y-3">
          {PERKS.map((perk) => (
            <li key={perk} className="flex items-center gap-3 text-sm"><Check className="h-4 w-4 shrink-0 text-dash-accent" aria-hidden />{perk}</li>
          ))}
        </ul>
        <div role="status" className="mt-7">
          {email === 'saved' ? (
            <p className="text-sm leading-relaxed text-dash-secondary">You&apos;re on the list. We&apos;ll email you when Pro opens.</p>
          ) : asked ? (
            <>
              <p className="text-sm leading-relaxed text-dash-secondary">Pro isn&apos;t open yet, so you haven&apos;t been charged. Want to know when it is?</p>
              <button type="button" onClick={joinWaitlist} disabled={email === 'saving'} className={`mt-4 w-full ${primaryButton}`}>
                {email === 'saving' ? 'Saving…' : 'Email me when Pro opens'}
              </button>
              {email === 'failed' && <p className="mt-3 text-sm text-dash-error">That didn&apos;t save. Try again.</p>}
            </>
          ) : (
            <button
              type="button"
              onClick={() => { posthog.capture('paywall_clicked', { repo, price: PRICE, from }); setAsked(true) }}
              className={`w-full ${primaryButton}`}
            >
              Get Pro for {PRICE}
            </button>
          )}
        </div>
        {onClose && <button type="button" onClick={onClose} className={`mt-3 w-full justify-center ${textButton}`}>{asked ? 'Go back' : 'Not now'}</button>}
      </div>
    </div>
  )
}
