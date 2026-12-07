import { NextRequest, NextResponse } from 'next/server'
import { verifyGitHubSignature, parsePushEvent } from '@/lib/github-webhook'
import { inngest } from '@/lib/inngest/client'

// GitHub push webhook. Does the minimum synchronously — verify, filter,
// enqueue — and returns 202 fast. All real work happens in the Inngest
// function (lib/inngest/functions.ts), because GitHub times out webhook
// deliveries after 10 seconds.
export async function POST(req: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'WEBHOOK_NOT_CONFIGURED' }, { status: 503 })

  const rawBody = await req.text()
  if (!verifyGitHubSignature(rawBody, req.headers.get('x-hub-signature-256'), secret)) {
    return NextResponse.json({ error: 'INVALID_SIGNATURE' }, { status: 401 })
  }

  const eventType = req.headers.get('x-github-event')
  if (eventType === 'ping') return NextResponse.json({ ok: true })
  if (eventType !== 'push') return NextResponse.json({ ignored: `event ${eventType}` }, { status: 202 })

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 })
  }

  const parsed = parsePushEvent(payload)
  if ('ignore' in parsed) return NextResponse.json({ ignored: parsed.ignore }, { status: 202 })

  // GitHub reuses the delivery ID on redelivery; using it as the Inngest event
  // ID makes Inngest drop duplicates, so a retried webhook never runs twice.
  const deliveryId = req.headers.get('x-github-delivery') ?? undefined
  await inngest.send({ id: deliveryId, name: 'github/push.received', data: parsed.event })

  return NextResponse.json({ queued: true }, { status: 202 })
}
