'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import posthog from 'posthog-js'
import type { Progress } from '@/lib/course-store'
import type { Lesson } from '@/lib/lesson'

const SAVE_DELAY_MS = 800

interface Props {
  repo: string
  courseId: string
  lesson: Lesson
  progress: Progress | null
}

/**
 * Shows public/lesson.html. It runs in a sandbox with no access to the site, so
 * the two only talk by message: we send the lesson, it reports progress back.
 */
export default function LessonFrame({ repo, courseId, lesson, progress }: Props) {
  const router = useRouter()
  const frame = useRef<HTMLIFrameElement>(null)
  // The starting point only. Later progress lives in the frame.
  const initial = useRef({ lesson, progress })

  useEffect(() => {
    let pending: string | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let done = Object.keys(initial.current.progress?.done ?? {}).length

    const save = () => {
      clearTimeout(timer)
      if (!pending) return
      const body = pending
      pending = null
      // keepalive: still sent when the student closes the tab.
      fetch('/api/course/progress', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
        .then((res) => { if (!res.ok) throw new Error(`Course progress not saved: ${res.status}`) })
        .catch((err) => posthog.captureException(err))
    }

    const onMessage = (e: MessageEvent) => {
      const target = frame.current?.contentWindow
      if (!target || e.source !== target) return
      if (e.data?.type === 'lesson:ready') {
        // '*' because a sandboxed page has no origin to name.
        target.postMessage({ type: 'lesson:start', ...initial.current }, '*')
        posthog.capture('course_opened', { repo })
      }
      if (e.data?.type === 'lesson:test') {
        posthog.capture('prep_repo_clicked', { repo, action: 'Test me', from: 'course' })
        router.push(`/practice/${repo}?start=1`)
      }
      if (e.data?.type === 'lesson:progress') {
        const { progress, lessonsDone, lessonsTotal } = e.data
        if (lessonsDone > done) {
          posthog.capture('lesson_completed', { repo, lessons_done: lessonsDone, lessons_total: lessonsTotal })
          if (lessonsDone === lessonsTotal) posthog.capture('course_completed', { repo })
        }
        done = lessonsDone
        pending = JSON.stringify({ repo, courseId, progress, lessonsDone, lessonsTotal })
        clearTimeout(timer)
        timer = setTimeout(save, SAVE_DELAY_MS)
      }
    }

    window.addEventListener('message', onMessage)
    window.addEventListener('pagehide', save)
    // Set here, not in JSX, so the frame can't say "ready" before we're listening.
    if (frame.current) frame.current.src = '/lesson.html'
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [repo, courseId, router])

  return <iframe ref={frame} title={`Lessons for ${repo}`} sandbox="allow-scripts" className="min-h-0 w-full flex-1 border-0" />
}
