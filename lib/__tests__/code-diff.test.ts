import { describe, expect, it } from 'vitest'
import { categorizePath, summarizeDiff, formatDiffForPrompt, type DiffFile } from '../code-diff'

const file = (filename: string, status = 'modified', patch?: string): DiffFile => ({
  filename,
  status,
  additions: 2,
  deletions: 1,
  patch,
})

describe('categorizePath', () => {
  it.each([
    ['.github/workflows/ci.yml', 'ci'],
    ['package.json', 'dependencies'],
    ['backend/requirements.txt', 'dependencies'],
    ['src/__tests__/api.test.ts', 'tests'],
    ['lib/utils.spec.js', 'tests'],
    ['tests/test_model.py', 'tests'],
    ['README.md', 'docs'],
    ['docs/architecture.png', 'docs'],
    ['public/logo.png', 'assets'],
    ['src/server.ts', 'source'],
    ['tsconfig.json', 'config'],
  ])('%s -> %s', (path, expected) => {
    expect(categorizePath(path)).toBe(expected)
  })
})

describe('summarizeDiff', () => {
  it('counts categories, totals and changed source files', () => {
    const s = summarizeDiff(
      [file('src/a.ts'), file('src/b.test.ts'), file('src/old.ts', 'removed'), file('README.md')],
      'aaa',
      'bbb'
    )
    expect(s.totalFiles).toBe(4)
    expect(s.additions).toBe(8)
    expect(s.byCategory.source).toBe(2)
    expect(s.byCategory.tests).toBe(1)
    expect(s.changedSourceFiles).toEqual(['src/a.ts', 'src/b.test.ts']) // removed files excluded
    expect(s.touchesReadme).toBe(true)
    expect(s.meaningful).toBe(true)
  })

  it('treats asset/config-only pushes as not meaningful', () => {
    const s = summarizeDiff([file('public/hero.png'), file('.prettierrc')], 'a', 'b')
    expect(s.meaningful).toBe(false)
    expect(s.highlights).toEqual([])
  })

  it('treats an empty diff as not meaningful', () => {
    expect(summarizeDiff([], 'a', 'b').meaningful).toBe(false)
  })
})

describe('formatDiffForPrompt', () => {
  it('includes the summary line and patches for relevant files only', () => {
    const files = [file('src/a.ts', 'modified', '+const x = 1'), file('public/a.png', 'added', 'binary')]
    const out = formatDiffForPrompt(summarizeDiff(files, 'abcdef1234', '1234567abc'), files)
    expect(out).toContain('2 file(s) changed')
    expect(out).toContain('abcdef1..1234567')
    expect(out).toContain('+const x = 1')
    expect(out).not.toContain('binary')
  })
})
