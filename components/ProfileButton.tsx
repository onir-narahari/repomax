'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'
import AuthModal from '@/components/AuthModal'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { ChevronDown, ChevronsUpDown } from 'lucide-react'
import { focusRing } from '@/components/dashboard-styles'

interface Props {
  /** 'pill' is the site header; the dashboard uses 'sidebar' (opens upward) and 'avatar' (mobile). */
  variant?: 'pill' | 'sidebar' | 'avatar'
  /** For the dashboard variants, where scores are a tab rather than another page. */
  onOpenScores?: () => void
}

export default function ProfileButton({ variant = 'pill', onOpenScores }: Props) {
  const router = useRouter()
  const [user, setUser] = useState<SupabaseUser | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [showAuth, setShowAuth] = useState(false)
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const supabase = createClient()

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null)
      setAuthReady(true)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null)
      setAuthReady(true)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!dropdownOpen) return
    function handleEscape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      setDropdownOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [dropdownOpen])

  const handleAuthSuccess = () => {
    setShowAuth(false)
    router.push('/profile')
  }

  const handleSignOut = async () => {
    await supabase.auth.signOut()
    // A full page load, not router.push: the router may have saved "/ goes to /profile" from while they were signed in.
    window.location.assign('/')
  }

  const username =
    user?.user_metadata?.username ||
    user?.email?.split('@')[0] ||
    'user'

  const initial = username[0].toUpperCase()

  if (variant !== 'pill') {
    if (!user) return <div className={variant === 'sidebar' ? 'h-[52px]' : 'h-11 w-11'} aria-hidden="true" />
    const avatar = <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-dash-control bg-dash-hover text-sm font-semibold text-dash-text">{initial}</span>
    const item = `flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm text-dash-secondary transition-colors hover:bg-dash-hover hover:text-dash-text md:min-h-9 ${focusRing}`
    return (
      <div ref={ref} className="relative">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setDropdownOpen((v) => !v)}
          aria-haspopup="true"
          aria-expanded={dropdownOpen}
          aria-label={`Account: ${username}`}
          className={`flex items-center rounded-lg transition-colors hover:bg-dash-hover ${focusRing} ${variant === 'sidebar' ? 'w-full gap-3 px-2 py-2' : 'h-11 w-11 justify-center'}`}
        >
          {avatar}
          {variant === 'sidebar' && <>
              <span className="min-w-0 flex-1 truncate text-left text-sm font-medium text-dash-text">{username}</span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-dash-muted" aria-hidden />
            </>}
        </button>
        {dropdownOpen && (
          <div className={`absolute z-50 w-64 rounded-xl border border-dash-line bg-dash-surface p-1.5 shadow-xl shadow-black/10 ${variant === 'sidebar' ? 'bottom-full left-0 mb-2' : 'right-0 top-full mt-2'}`}>
            <div className="mb-1.5 border-b border-dash-line px-3 pb-3 pt-2">
              <p className="break-words text-sm font-medium text-dash-text">{username}</p>
              <p className="mt-0.5 break-words text-[13px] text-dash-secondary">{user.email}</p>
            </div>
            <button type="button" onClick={() => { setDropdownOpen(false); onOpenScores?.() }} className={item}>Repos Scored</button>
            <button type="button" onClick={handleSignOut} className={item}>Sign out</button>
          </div>
        )}
      </div>
    )
  }

  if (!authReady) {
    return (
      <div
        className="h-9 w-[132px] animate-pulse rounded-full border border-dash-line bg-dash-surface"
        aria-hidden="true"
      />
    )
  }

  if (!user) {
    return (
      <>
        <button
          onClick={() => { setAuthMode('signin'); setShowAuth(true) }}
          className="flex items-center gap-2 rounded-full border border-dash-control bg-dash-bg px-4 py-2 text-sm font-medium text-dash-secondary transition hover:border-dash-control hover:bg-dash-hover hover:text-dash-text focus:outline-none"
        >
          Sign in / Sign up
        </button>

        {showAuth && (
          <AuthModal
            initialMode={authMode}
            onClose={() => setShowAuth(false)}
            onSuccess={handleAuthSuccess}
            redirectPath="/profile"
          />
        )}
      </>
    )
  }

  return (
    <>
      <div ref={ref} className="relative">
        <button
          ref={triggerRef}
          onClick={() => setDropdownOpen((v) => !v)}
          aria-haspopup="true"
          aria-expanded={dropdownOpen}
          className="flex items-center gap-2.5 rounded-full border border-dash-line bg-dash-surface py-1.5 pl-1.5 pr-3 text-sm font-medium text-dash-secondary transition hover:border-dash-control hover:text-dash-text focus:outline-none"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-dash-accent text-xs font-bold text-dash-bg">
            {initial}
          </span>
          <span className="max-w-[120px] truncate text-dash-text">{username}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-dash-muted transition-transform duration-150 ${dropdownOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {dropdownOpen && (
          <div className="absolute right-0 top-11 z-50 w-60 overflow-hidden rounded-xl border border-dash-line bg-dash-surface shadow-xl shadow-black/10">
            <div className="border-b border-dash-line px-4 py-3.5">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-dash-accent text-sm font-bold text-dash-bg">
                  {initial}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-dash-text">{username}</p>
                  <p className="truncate text-xs text-dash-muted">{user.email}</p>
                </div>
              </div>
            </div>
            <div className="p-1.5">
              <Link
                href="/profile?view=past"
                onClick={() => setDropdownOpen(false)}
                className="flex w-full rounded-lg px-3 py-2 text-left text-sm text-dash-secondary transition hover:bg-dash-hover hover:text-dash-text"
              >
                My Scores
              </Link>
              <button
                onClick={handleSignOut}
                className="w-full rounded-lg px-3 py-2 text-left text-sm text-dash-secondary transition hover:bg-dash-hover hover:text-dash-text"
              >
                Sign out
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
