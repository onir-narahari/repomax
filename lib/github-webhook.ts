import { createHmac, timingSafeEqual } from 'node:crypto'

// Pure helpers for the GitHub webhook (app/api/webhooks/github/route.ts).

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

interface RepoPayload {
  name?: string
  owner?: { login?: string; name?: string }
  default_branch?: string
  private?: boolean
}

type Parsed<T> = { event: T } | { ignore: string }

export interface PushEvent {
  owner: string
  repo: string
  before: string
  after: string
}

/**
 * Push → re-score. Only pushes to the default branch of public repos
 * (RepoMax only reads public repos) that aren't branch deletions.
 */
export function parsePushEvent(payload: unknown): Parsed<PushEvent> {
  const p = payload as { ref?: string; before?: string; after?: string; deleted?: boolean; repository?: RepoPayload }
  const repo = p.repository
  const owner = repo?.owner?.login ?? repo?.owner?.name
  if (!repo?.name || !owner || !p.before || !p.after) return { ignore: 'malformed payload' }
  if (p.deleted || /^0+$/.test(p.after)) return { ignore: 'branch deleted' }
  if (repo.private) return { ignore: 'private repo' }
  if (p.ref !== `refs/heads/${repo.default_branch}`) return { ignore: 'not default branch' }
  return { event: { owner, repo: repo.name, before: p.before, after: p.after } }
}

export interface PullRequestEvent {
  owner: string
  repo: string
  number: number
  title: string
  headSha: string
  baseSha: string
}

// opened = new PR, synchronize = new commits pushed to it, reopened = back from closed.
const PR_ACTIONS = new Set(['opened', 'synchronize', 'reopened', 'ready_for_review'])

/** PR → impact report. Only open, non-draft PRs into the default branch of public repos. */
export function parsePullRequestEvent(payload: unknown): Parsed<PullRequestEvent> {
  const p = payload as {
    action?: string
    number?: number
    pull_request?: { title?: string; draft?: boolean; head?: { sha?: string }; base?: { sha?: string; ref?: string } }
    repository?: RepoPayload
  }
  const repo = p.repository
  const owner = repo?.owner?.login
  const headSha = p.pull_request?.head?.sha
  const base = p.pull_request?.base
  if (!repo?.name || !owner || !p.number || !headSha || !base?.sha) return { ignore: 'malformed payload' }
  if (!p.action || !PR_ACTIONS.has(p.action)) return { ignore: `action ${p.action}` }
  if (p.pull_request?.draft) return { ignore: 'draft PR' }
  if (repo.private) return { ignore: 'private repo' }
  // The code index mirrors the default branch (push re-scoring keeps it there).
  // PRs into other branches would need a different baseline, so they're skipped.
  if (repo.default_branch && base.ref !== repo.default_branch) return { ignore: 'not targeting default branch' }
  return { event: { owner, repo: repo.name, number: p.number, title: p.pull_request?.title ?? '', headSha, baseSha: base.sha } }
}
