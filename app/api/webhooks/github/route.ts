import { NextRequest, NextResponse } from 'next/server'
import { verifyGitHubSignature, parsePushEvent, parsePullRequestEvent } from '@/lib/github-webhook'
import { setHeadSha } from '@/lib/analysis-cache'
import { inngest } from '@/lib/inngest/client'

// GitHub webhook. Does the minimum synchronously — verify, filter, enqueue —
// and returns 202 fast. The real work runs in Inngest (lib/inngest/functions.ts)
// because GitHub gives up on a webhook delivery after 10 seconds.
//
//   push          → deep re-score of the repo
//   pull_request  → PR impact report
export async function POST(req: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'WEBHOOK_NOT_CONFIGURED' }, { status: 503 })

  const rawBody = await req.text()
  if (!verifyGitHubSignature(rawBody, req.headers.get('x-hub-signature-256'), secret)) {
    return NextResponse.json({ error: 'INVALID_SIGNATURE' }, { status: 401 })
  }

  const eventType = req.headers.get('x-github-event')
  if (eventType === 'ping') return NextResponse.json({ ok: true })

  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'INVALID_JSON' }, { status: 400 })
  }

  // GitHub reuses the delivery ID when it redelivers; using it as the Inngest
  // event ID makes Inngest drop the duplicate, so nothing runs twice.
  const id = req.headers.get('x-github-delivery') ?? undefined

  if (eventType === 'push') {
    const parsed = parsePushEvent(payload)
    if ('ignore' in parsed) return NextResponse.json({ ignored: parsed.ignore }, { status: 202 })
    const { owner, repo, after } = parsed.event
    // Keep the "latest commit" pointer fresh so /api/analyze cache hits skip GitHub.
    await setHeadSha(owner, repo, after, 'webhook')
    await inngest.send({ id, name: 'github/push.received', data: parsed.event })
    return NextResponse.json({ queued: 'push' }, { status: 202 })
  }

  if (eventType === 'pull_request') {
    const parsed = parsePullRequestEvent(payload)
    if ('ignore' in parsed) return NextResponse.json({ ignored: parsed.ignore }, { status: 202 })
    await inngest.send({ id, name: 'github/pull_request.received', data: parsed.event })
    return NextResponse.json({ queued: 'pull_request' }, { status: 202 })
  }

  return NextResponse.json({ ignored: `event ${eventType}` }, { status: 202 })
}
