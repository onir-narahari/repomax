'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export const MAX_SECONDS = 120
const FORMATS = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'] // Safari only records mp4
const BITS_PER_SECOND = 32_000 // plenty for speech, and keeps two minutes near 0.5 MB

export type MicProblem = 'blocked' | 'missing'

/** Records one answer at a time from the microphone, stopping by itself at two minutes. */
export function useRecorder(onDone: (audio: Blob) => void) {
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0) // 0-1, so the student can see they're being heard
  const [problem, setProblem] = useState<MicProblem | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const cleanup = useRef<() => void>(() => {})
  const starting = useRef(false)
  const mounted = useRef(true)
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone }, [onDone])

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const start = useCallback(async () => {
    if (starting.current || recorder.current?.state === 'recording') return
    starting.current = true
    setProblem(null)
    let stream: MediaStream | null = null
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('unsupported')
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      const mic = stream
      const release = () => mic.getTracks().forEach((t) => t.stop())
      if (!mounted.current) return release() // left the page while the browser was asking

      const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f))
      const rec = new MediaRecorder(mic, { mimeType, audioBitsPerSecond: BITS_PER_SECOND })
      const chunks: Blob[] = []
      const context = new AudioContext()
      void context.resume() // Safari can start it paused after the permission prompt
      const meter = context.createAnalyser()
      meter.fftSize = 512
      context.createMediaStreamSource(mic).connect(meter)
      const samples = new Uint8Array(meter.fftSize)
      const startedAt = Date.now()
      const timer = setInterval(() => {
        const passed = (Date.now() - startedAt) / 1000
        meter.getByteTimeDomainData(samples)
        const loudness = Math.sqrt(samples.reduce((sum, s) => sum + ((s - 128) / 128) ** 2, 0) / samples.length)
        setLevel(Math.min(1, loudness * 6))
        setSeconds(Math.min(MAX_SECONDS, Math.floor(passed)))
        if (passed >= MAX_SECONDS && rec.state === 'recording') rec.stop()
      }, 100)
      cleanup.current = () => {
        clearInterval(timer)
        void context.close()
        release()
        cleanup.current = () => {}
      }
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      rec.onstop = () => {
        cleanup.current()
        if (!mounted.current) return
        setRecording(false)
        setLevel(0)
        done.current(new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/webm' }))
      }
      recorder.current = rec
      rec.start(1000)
      setSeconds(0)
      setRecording(true)
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop())
      setProblem(err instanceof DOMException && err.name === 'NotAllowedError' ? 'blocked' : 'missing')
    } finally {
      starting.current = false
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (recorder.current?.state === 'recording') recorder.current.stop()
      cleanup.current()
    }
  }, [])

  return { recording, seconds, level, problem, start, stop }
}
