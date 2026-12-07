import { createHmac, timingSafeEqual } from 'node:crypto'

// Pure helpers for the GitHub push webhook (app/api/webhooks/github/route.ts).

/**
 * Verifies GitHub's `X-Hub-Signature-256` header: HMAC-SHA256 of the raw
 * request body, keyed with the webhook secret. Must run on the raw body —
 * re-serialized JSON would produce a different signature. Uses a
 * constant-time comparison so the check doesn't leak timing information.
 */
export function verifyGitHubSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader?.startsWith('sha256=')) return false
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'))
  const received = Buffer.from(signatureHeader)
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export interface PushEvent {
  owner: string
  repo: string
  before: string
  after: string
}

/**
 * Extracts what the pipeline needs from a push payload, or returns a reason
 * to ignore it. We only re-analyze pushes to the default branch of public
 * repos (RepoMax only reads public repos) that weren't branch deletions.
 */
export function parsePushEvent(payload: unknown): { event: PushEvent } | { ignore: string } {
  const p = payload as {
    ref?: string
    before?: string
    after?: string
    deleted?: boolean
    repository?: { name?: string; owner?: { login?: string; name?: string }; default_branch?: string; private?: boolean }
  }
  const repo = p.repository
  const owner = repo?.owner?.login ?? repo?.owner?.name
  if (!repo?.name || !owner || !p.before || !p.after) return { ignore: 'malformed payload' }
  if (p.deleted || /^0+$/.test(p.after)) return { ignore: 'branch deleted' }
  if (repo.private) return { ignore: 'private repo' }
  if (p.ref !== `refs/heads/${repo.default_branch}`) return { ignore: 'not default branch' }
  return { event: { owner, repo: repo.name, before: p.before, after: p.after } }
}
