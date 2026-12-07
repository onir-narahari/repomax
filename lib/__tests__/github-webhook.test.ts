import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parsePushEvent, verifyGitHubSignature } from '../github-webhook'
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

describe('analysisCacheKey', () => {
  it('is case-insensitive on repo, normalizes the role, and changes with the SHA', () => {
    expect(analysisCacheKey('Alice', 'Todo', 'abc')).toBe('repomax:analysis:v1:alice/todo@abc:none')
    expect(analysisCacheKey('alice', 'todo', 'abc', ' Backend  Engineer ')).toBe(
      'repomax:analysis:v1:alice/todo@abc:backend-engineer'
    )
    expect(analysisCacheKey('alice', 'todo', 'def')).not.toBe(analysisCacheKey('alice', 'todo', 'abc'))
  })
})
