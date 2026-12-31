import { NextRequest, NextResponse } from 'next/server'
import { MAX_ANSWER, transcribe } from '@/lib/practice'
import { claimTranscription, getPractice, saveAnswer, statusOf, stopTranscriptions, type AnswerNumber } from '@/lib/practice-store'
import { createClient } from '@/lib/supabase-server'

export const maxDuration = 60

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })
const MAX_AUDIO_BYTES = 3_000_000 // two minutes is about 0.5 MB, or 2 MB in a browser that ignores the bitrate we ask for
const TWO_MINUTES_OF_TEXT = 4_500 // characters, at a pace nobody speaks
const EXTENSIONS: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }

// POST /api/practice/:id/answer, form data: number (1-3) and audio or text.
// Saves the answer as text and sends it back. The recording isn't kept.
// Empty text means the student skipped the question.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { data } = await (await createClient()).auth.getUser()
  if (!data.user) return fail('NOT_SIGNED_IN', 401)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_AUDIO_BYTES + 10_000) return fail('TOO_LONG', 413)
  const form = await req.formData().catch(() => null)
  const number = Number(form?.get('number'))
  const audio = form?.get('audio')
  const text = form?.get('text')
  if (![1, 2, 3].includes(number) || (typeof text !== 'string' && !(audio instanceof Blob))) return fail('INVALID_PARAMS', 400)

  try {
    const { id } = await params
    const row = await getPractice(id, data.user.id)
    if (!row) return fail('NOT_FOUND', 404)
    if (statusOf(row) !== 'ready') return fail('NOT_OPEN', 409)

    let answer: string
    if (audio instanceof Blob) {
      const extension = EXTENSIONS[audio.type.split(';')[0]]
      if (!extension || audio.size === 0) return fail('INVALID_PARAMS', 400)
      if (audio.size > MAX_AUDIO_BYTES) return fail('TOO_LONG', 413)
      if (!(await claimTranscription(row))) return fail('TOO_MANY_RECORDINGS', 429)
      const heard = await transcribe(audio, extension, row.keywords ?? [])
      if (heard.length > TWO_MINUTES_OF_TEXT) await stopTranscriptions(row.id)
      answer = heard.slice(0, MAX_ANSWER)
      if (!answer) return fail('NO_SPEECH', 422)
    } else {
      answer = (text as string).trim().slice(0, MAX_ANSWER)
    }
    if (!(await saveAnswer(row.id, number as AnswerNumber, answer))) return fail('NOT_OPEN', 409)
    return NextResponse.json({ answer })
  } catch (err) {
    console.error('[RepoMax] practice answer failed:', err)
    return fail('ANSWER_ERROR', 500)
  }
}
