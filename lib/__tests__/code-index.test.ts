import { describe, expect, it } from 'vitest'
import { estimateTokens, planIndex, repoKey, type TreeFile } from '../code-index'

const file = (path: string, sha: string, size = 100): TreeFile => ({ path, sha, size })

describe('planIndex', () => {
  const tree = [
    file('src/index.ts', 'sha-index'),
    file('src/changed.ts', 'sha-new'),
    file('src/new.ts', 'sha-n'),
    file('README.md', 'sha-readme'), // not source → never indexed
    file('src/huge.ts', 'sha-huge', 500_000), // too big → skipped
  ]
  const existing = [
    { path: 'src/index.ts', blob_sha: 'sha-index' }, // unchanged
    { path: 'src/changed.ts', blob_sha: 'sha-old' }, // content changed
    { path: 'src/deleted.ts', blob_sha: 'sha-gone' }, // removed from repo
  ]

  it('indexes only new or changed files, reuses unchanged ones, deletes removed ones', () => {
    const plan = planIndex(tree, existing)
    expect(plan.toIndex.map((f) => f.path).sort()).toEqual(['src/changed.ts', 'src/new.ts'])
    expect(plan.toDelete).toEqual(['src/deleted.ts'])
    expect(plan.unchanged).toBe(1)
    expect(plan.totalSelected).toBe(3)
  })

  it('indexes everything selected on the first run', () => {
    const plan = planIndex(tree, [])
    expect(plan.toIndex).toHaveLength(3)
    expect(plan.toDelete).toEqual([])
  })

  it('caps very large repos and drops files that fall outside the cap', () => {
    const big = Array.from({ length: 1500 }, (_, i) => file(`src/f${i}.ts`, `s${i}`))
    const plan = planIndex(big, [], 1000)
    expect(plan.totalSelected).toBe(1000)
    expect(plan.toIndex).toHaveLength(1000)
  })
})

describe('helpers', () => {
  it('repoKey lowercases owner/repo', () => {
    expect(repoKey('Alice', 'Todo-App')).toBe('alice/todo-app')
  })

  it('estimateTokens uses ~4 chars per token', () => {
    expect(estimateTokens(0)).toBe(0)
    expect(estimateTokens(400)).toBe(100)
    expect(estimateTokens(401)).toBe(101)
  })
})
