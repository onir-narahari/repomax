import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parsePullRequestEvent, parsePushEvent, verifyGitHubSignature } from '../github-webhook'
import { analysisCacheKey } from '../analysis-cache'

const SECRET = 'test-secret'
const sign = (body: string, secret = SECRET) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

describe('verifyGitHubSignature', () => {
  const body = '{"hello":"world"}'

  it('accepts a correct signature', () => {
    expect(verifyGitHubSignature(body, sign(body), SECRET)).toBe(true)
  })

  it('rejects a wrong secret, a tampered body, and missing/malformed headers', () => {
    expect(verifyGitHubSignature(body, sign(body, 'other'), SECRET)).toBe(false)
    expect(verifyGitHubSignature(body + ' ', sign(body), SECRET)).toBe(false)
    expect(verifyGitHubSignature(body, null, SECRET)).toBe(false)
    expect(verifyGitHubSignature(body, 'sha1=abc', SECRET)).toBe(false)
    expect(verifyGitHubSignature(body, 'sha256=short', SECRET)).toBe(false)
  })
})

describe('parsePushEvent', () => {
  const base = {
    ref: 'refs/heads/main',
    before: 'a'.repeat(40),
    after: 'b'.repeat(40),
    deleted: false,
    repository: { name: 'todo', owner: { login: 'alice' }, default_branch: 'main', private: false },
  }

  it('extracts owner/repo/shas for a default-branch push', () => {
    expect(parsePushEvent(base)).toEqual({
      event: { owner: 'alice', repo: 'todo', before: base.before, after: base.after },
    })
  })

  it('ignores non-default branches, private repos, deletions and malformed payloads', () => {
    expect(parsePushEvent({ ...base, ref: 'refs/heads/feature' })).toEqual({ ignore: 'not default branch' })
    expect(parsePushEvent({ ...base, repository: { ...base.repository, private: true } })).toEqual({ ignore: 'private repo' })
    expect(parsePushEvent({ ...base, deleted: true })).toEqual({ ignore: 'branch deleted' })
    expect(parsePushEvent({})).toEqual({ ignore: 'malformed payload' })
  })
})

describe('parsePullRequestEvent', () => {
  const base = {
    action: 'opened',
    number: 12,
    pull_request: { title: 'Add auth', draft: false, head: { sha: 'c'.repeat(40) }, base: { sha: 'b'.repeat(40), ref: 'main' } },
    repository: { name: 'todo', owner: { login: 'alice' }, private: false, default_branch: 'main' },
  }

  it('extracts the PR for opened / synchronize / reopened', () => {
    const expected = { event: { owner: 'alice', repo: 'todo', number: 12, title: 'Add auth', headSha: 'c'.repeat(40), baseSha: 'b'.repeat(40) } }
    expect(parsePullRequestEvent(base)).toEqual(expected)
    expect(parsePullRequestEvent({ ...base, action: 'synchronize' })).toEqual(expected)
  })

  it('ignores closed PRs, drafts, private repos and malformed payloads', () => {
    expect(parsePullRequestEvent({ ...base, action: 'closed' })).toEqual({ ignore: 'action closed' })
    expect(parsePullRequestEvent({ ...base, pull_request: { ...base.pull_request, draft: true } })).toEqual({ ignore: 'draft PR' })
    expect(parsePullRequestEvent({ ...base, repository: { ...base.repository, private: true } })).toEqual({ ignore: 'private repo' })
    expect(parsePullRequestEvent({})).toEqual({ ignore: 'malformed payload' })
  })

  it('only takes PRs into the default branch (the code index mirrors it)', () => {
    const intoDevelop = { ...base, pull_request: { ...base.pull_request, base: { sha: 'b'.repeat(40), ref: 'develop' } } }
    expect(parsePullRequestEvent(intoDevelop)).toEqual({ ignore: 'not targeting default branch' })
  })
})

describe('analysisCacheKey', () => {
  it('is case-insensitive on repo, normalizes the role, and changes with the SHA', () => {
    expect(analysisCacheKey('Alice', 'Todo', 'abc')).toBe('repomax:analysis:v1:alice/todo@abc:none')
    expect(analysisCacheKey('alice', 'todo', 'abc', ' Backend  Engineer ')).toBe(
      'repomax:analysis:v1:alice/todo@abc:backend-engineer'
    )
    expect(analysisCacheKey('alice', 'todo', 'def')).not.toBe(analysisCacheKey('alice', 'todo', 'abc'))
  })
})
