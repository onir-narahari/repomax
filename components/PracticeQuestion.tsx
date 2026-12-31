'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import posthog from 'posthog-js'
import { Keyboard, Mic, Square } from 'lucide-react'
import { focusRing, panel, primaryButton, secondaryButton, textButton } from '@/components/dashboard-styles'
import { MAX_SECONDS, useRecorder } from '@/lib/use-recorder'

const WRAP_UP_SECONDS = 60
const HURRY_SECONDS = 15
const BARS = [0.45, 0.75, 1, 0.75, 0.45]
const TOPICS = ['How it works', 'Why it was built this way', 'When things go wrong'] // the order writeQuestions keeps
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const bigSecondary = `${secondaryButton} sm:h-13 sm:px-6`
const buttons = 'mt-6 flex flex-col gap-3 sm:flex-row sm:items-center'
const note = 'text-[15px] leading-6 text-dash-secondary'

const PROBLEMS: Record<string, string> = {
  NO_SPEECH: "We couldn't hear anything in that recording. Check your microphone and try again.",
  TOO_LONG: 'That recording is too big to send. Try a shorter answer.',
  TOO_MANY_RECORDINGS: "You've used all the recordings for this practice. Type this answer instead.",
  NOT_OPEN: 'This practice is already being graded. Refresh the page.',
  NOT_SIGNED_IN: "You've been signed out. Sign in again in another tab, then come back and send this answer.",
}
const BAD_RECORDING = ['NO_SPEECH', 'TOO_LONG'] // sending the same one again won't help

interface Props {
  practiceId: string
  number: number
  total: number
  question: string
  saved: string | null
  onSaved: (answer: string) => void
  onNext: () => void
}

/**
 * One question. It stays blurred until the student is ready, then they have
 * two minutes to record or type. Whatever they have when time runs out is sent.
 * They get two tries, and running out of time with nothing to send uses one.
 * Give it a new key per question.
 */
export default function PracticeQuestion({ practiceId, number, total, question, saved, onSaved, onNext }: Props) {
  const [shown, setShown] = useState(saved !== null)
  const [left, setLeft] = useState(MAX_SECONDS)
  const [running, setRunning] = useState(false)
  const [timeUp, setTimeUp] = useState(false)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [unsent, setUnsent] = useState<Blob | null>(null) // kept so a bad connection doesn't cost them the answer
  const [secondTry, setSecondTry] = useState(false)
  const [redoing, setRedoing] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const ready = useRef<HTMLButtonElement>(null)
  const deadline = useRef(0)
  const askingForMic = useRef(false)
  useEffect(() => { ready.current?.focus() }, [])

  const startClock = useCallback(() => {
    deadline.current = Date.now() + MAX_SECONDS * 1000
    setLeft(MAX_SECONDS)
    setTimeUp(false)
    setRunning(true)
  }, [])

  const send = useCallback(async (answer: Blob | string) => {
    const spoken = typeof answer !== 'string'
    setRunning(false)
    setSending(true)
    setError('')
    const form = new FormData()
    form.set('number', String(number))
    if (spoken) form.set('audio', answer, 'answer')
    else form.set('text', answer)
    const res = await fetch(`/api/practice/${practiceId}/answer`, { method: 'POST', body: form }).catch(() => null)
    const body = await res?.json().catch(() => null)
    setSending(false)
    if (res?.ok && typeof body?.answer === 'string') {
      setUnsent(null)
      setRedoing(false)
      setTyping(false)
      posthog.capture('practice_answered', { number, how: spoken ? 'spoken' : answer ? 'typed' : 'skipped' })
      onSaved(body.answer)
      return true
    }
    const code = (body?.error as string) ?? 'UNKNOWN'
    posthog.capture('practice_answer_failed', { number, error_code: code })
    setError(PROBLEMS[code] ?? (spoken ? "We couldn't save that answer. Your recording is still here, so try again." : "We couldn't save that. Check your connection and try again."))
    if (code === 'TOO_MANY_RECORDINGS') setTyping(true)
    if (spoken) setUnsent(BAD_RECORDING.includes(code) ? null : answer)
    return false
  }, [number, practiceId, onSaved])

  const { recording, seconds, level, problem, start, stop } = useRecorder(send)
  const showTyping = typing || problem !== null
  const answered = saved !== null && !redoing

  const outOfTime = useRef(() => {})
  useEffect(() => {
    outOfTime.current = () => {
      setRunning(false)
      if (recording) stop()
      else if (text.trim()) void send(text)
      else setTimeUp(true)
    }
  })
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      if (askingForMic.current) return
      const now = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))
      setLeft(now)
      if (now === 0) outOfTime.current()
    }, 200)
    return () => clearInterval(timer)
  }, [running])

  const reveal = () => {
    setShown(true)
    startClock()
    heading.current?.focus()
  }
  const record = async () => {
    setTyping(false)
    setError('')
    if (!running) startClock()
    // The browser may ask for permission first. That shouldn't use up their time.
    const asked = Date.now()
    askingForMic.current = true
    await start()
    deadline.current += Date.now() - asked
    askingForMic.current = false
  }
  const type = () => {
    setTyping(true)
    if (!running && !unsent) startClock()
  }
  const tryAgain = () => {
    setSecondTry(true)
    setRedoing(saved !== null)
    setText('')
    startClock()
  }
  const keepFirst = () => {
    setRunning(false)
    setTimeUp(false)
    setRedoing(false)
    setUnsent(null)
    setTyping(false)
    setError('')
  }
  const skip = async () => {
    if (await send('')) onNext()
  }

  return (
    <section>
      <div className="flex gap-1.5" aria-hidden>
        {Array.from({ length: total }, (_, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < number ? 'bg-dash-accent' : 'bg-dash-line'}`} />)}
      </div>

      <div className={`mt-6 p-6 sm:p-10 ${panel}`}>
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm leading-5 text-dash-secondary"><span className="font-semibold text-dash-text">Question {number} of {total}</span><span className="hidden sm:inline"> · {TOPICS[number - 1]}</span></p>
          {!answered && !sending && (
            <p className="flex shrink-0 items-baseline gap-3 text-[13px] leading-5 text-dash-secondary">
              Try {secondTry ? 2 : 1} of 2
              <span role="timer" aria-label="Time left" className={`font-mono text-lg tabular-nums ${running && left <= HURRY_SECONDS ? 'text-dash-error' : running ? 'text-dash-text' : 'text-dash-muted'}`}>{clock(left)}</span>
            </p>
          )}
        </div>

        <div className="relative mt-6">
          {!shown && <h1 className="sr-only">Question {number} of {total}, hidden until you&apos;re ready</h1>}
          <h1
            ref={heading}
            tabIndex={-1}
            aria-hidden={!shown}
            className={`text-balance text-2xl font-semibold leading-8 tracking-[-0.02em] text-dash-text outline-none transition-[filter,opacity] duration-300 motion-reduce:transition-none sm:text-[28px] sm:leading-9 ${shown ? '' : 'pointer-events-none select-none opacity-60 blur-[10px]'}`}
          >
            {question}
          </h1>
        </div>

        {!shown ? (
          <div className="mt-8">
            <p className={note}>Your two minutes start when the question appears. Speak or type. You get two tries.</p>
            <button ref={ready} type="button" onClick={reveal} className={`mt-6 w-full sm:w-auto ${primaryButton}`}>I&apos;m ready</button>
          </div>
        ) : (
          <div className="mt-8 border-t border-dash-line pt-6">
            {sending ? (
              <p role="status" className={`animate-pulse motion-reduce:animate-none ${note}`}>Saving your answer…</p>
            ) : recording ? (
              <>
                <div className="flex items-center gap-4">
                  <div className="flex h-10 items-center gap-1" aria-hidden>
                    {BARS.map((size, i) => <span key={i} data-level className="w-1.5 rounded-full bg-dash-accent transition-[height] duration-100" style={{ height: `${6 + level * size * 34}px` }} />)}
                  </div>
                  <p role="status" className={note}>{seconds >= WRAP_UP_SECONDS ? 'Good length. Start wrapping up.' : 'Listening…'}</p>
                </div>
                <button type="button" onClick={stop} className={`mt-6 w-full sm:w-auto ${primaryButton}`}><Square className="h-3.5 w-3.5 fill-current" aria-hidden /> Finish answer</button>
              </>
            ) : answered ? (
              <>
                <h2 className="text-[13px] leading-5 text-dash-secondary">{saved ? 'Your answer' : 'You skipped this one'}</h2>
                {saved && <p tabIndex={0} aria-label="Your answer" role="group" className={`mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded text-[15px] leading-6 text-dash-text [overflow-wrap:anywhere] ${focusRing}`}>{saved}</p>}
                <div className={buttons}>
                  <button type="button" onClick={onNext} className={primaryButton}>{number < total ? 'Next question' : 'See my score'}</button>
                  {!secondTry && <button type="button" onClick={tryAgain} className={bigSecondary}>Use my second try</button>}
                </div>
                {!secondTry && <p className="mt-3 text-[13px] leading-5 text-dash-muted">A second answer replaces this one.</p>}
              </>
            ) : timeUp ? (
              <>
                <p role="alert" className={note}>{!secondTry ? "Time's up. You have one more try." : saved !== null ? "Time's up. We'll keep your first answer." : "Time's up, and that was your second try."}</p>
                <div className={buttons}>
                  {!secondTry
                    ? <button type="button" onClick={tryAgain} className={primaryButton}>Use my second try</button>
                    : <button type="button" onClick={saved !== null ? keepFirst : skip} className={primaryButton}>{saved !== null ? 'Keep my first answer' : 'Move on'}</button>}
                </div>
              </>
            ) : (
              <>
                {error && <p role="alert" className="mb-5 text-[15px] leading-6 text-dash-error">{error}</p>}
                {problem && (
                  <p role="alert" className={`mb-5 ${note}`}>
                    {problem === 'blocked' ? 'Your browser is blocking the microphone. Allow it in the address bar and try again, or type your answer.' : "We can't find a microphone. Connect one and try again, or type your answer."}
                  </p>
                )}
                {showTyping ? (
                  <>
                    <label htmlFor="typed-answer" className="text-[13px] leading-5 text-dash-secondary">Type it the way you&apos;d say it</label>
                    <textarea
                      id="typed-answer"
                      autoFocus
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      rows={6}
                      maxLength={6000}
                      className={`mt-2 w-full resize-y rounded-xl border border-dash-control bg-dash-bg p-4 text-base leading-6 text-dash-text sm:text-[15px] ${focusRing}`}
                    />
                    <div className={buttons}>
                      <button type="button" onClick={() => void send(text)} disabled={!text.trim()} className={`${primaryButton} disabled:cursor-not-allowed disabled:opacity-50`}>Finish answer</button>
                      <button type="button" onClick={() => void record()} className={bigSecondary}><Mic className="h-4 w-4" aria-hidden /> Record instead</button>
                    </div>
                  </>
                ) : (
                  <div className={buttons.replace('mt-6 ', '')}>
                    {unsent
                      ? <button type="button" onClick={() => void send(unsent)} className={primaryButton}>Send it again</button>
                      : <button type="button" onClick={() => void record()} className={primaryButton}><Mic className="h-4 w-4" aria-hidden /> Record answer</button>}
                    <button type="button" onClick={type} className={bigSecondary}><Keyboard className="h-4 w-4" aria-hidden /> Type answer</button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {shown && !answered && !recording && !sending && !(timeUp && secondTry) && (
        <button type="button" onClick={saved !== null ? keepFirst : skip} className={`mt-3 ${textButton}`}>{saved !== null ? 'Keep my first answer' : 'Skip this question'}</button>
      )}
    </section>
  )
}
