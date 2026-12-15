import { describe, expect, it } from 'vitest'
import {
  formatPrComment,
  groupRelatedFiles,
  measureContext,
  moduleName,
  queryTextForFile,
  selectQueryFiles,
  type MatchWithSource,
  type PrImpactReport,
} from '../pr-impact'
import { summarizeDiff, type DiffFile } from '../code-diff'

const diffFile = (filename: string, changes: number, status = 'modified'): DiffFile => ({
  filename,
  status,
  additions: changes,
  deletions: 0,
  patch: `+ change in ${filename}`,
})

const match = (path: string, similarity: number, queryFile: string, text = 'code'): MatchWithSource => ({
  path,
  startLine: 1,
  endLine: 10,
  text,
  similarity,
  queryFile,
})

describe('selectQueryFiles', () => {
  it('keeps changed source/test files, biggest changes first, skipping removed and non-code files', () => {
    const files = [
      diffFile('src/small.ts', 2),
      diffFile('src/big.ts', 50),
      diffFile('src/gone.ts', 9, 'removed'),
      diffFile('README.md', 30),
      diffFile('src/api.test.ts', 10),
    ]
    expect(selectQueryFiles(files).map((f) => f.filename)).toEqual(['src/big.ts', 'src/api.test.ts', 'src/small.ts'])
  })

  it('caps the number of query files', () => {
    const files = Array.from({ length: 20 }, (_, i) => diffFile(`src/f${i}.ts`, i))
    expect(selectQueryFiles(files, 5)).toHaveLength(5)
  })
})

describe('queryTextForFile', () => {
  it('combines the path and the diff', () => {
    expect(queryTextForFile(diffFile('src/a.ts', 1))).toBe('File: src/a.ts\n+ change in src/a.ts')
  })
})

describe('moduleName', () => {
  it.each([
    ['src/lib/auth.ts', 'auth'],
    ['src/components/Button/index.tsx', 'Button'],
    ['pkg/db/__init__.py', 'db'],
    ['main.go', 'main'],
  ])('%s -> %s', (path, expected) => {
    expect(moduleName(path)).toBe(expected)
  })
})

describe('groupRelatedFiles', () => {
  it('does not treat generic file names (route, client...) as a dependency signal', () => {
    const related = groupRelatedFiles(
      [match('src/other.ts', 0.9, 'app/api/x/route.ts', 'export const client = createClient(); route()')],
      ['app/api/x/route.ts', 'lib/inngest/client.ts']
    )
    expect(related[0].referencesChangedFile).toBe(false)
  })

  it('groups chunks by file, keeps the best similarity, and records which changes found them', () => {
    const related = groupRelatedFiles(
      [match('src/a.ts', 0.6, 'src/x.ts'), match('src/a.ts', 0.8, 'src/y.ts'), match('src/b.ts', 0.7, 'src/x.ts')],
      ['src/x.ts', 'src/y.ts']
    )
    expect(related[0]).toEqual({ path: 'src/a.ts', similarity: 0.8, relatedTo: ['src/x.ts', 'src/y.ts'], referencesChangedFile: false })
    expect(related[1].path).toBe('src/b.ts')
  })

  it('ranks files that reference a changed module above merely similar ones', () => {
    const related = groupRelatedFiles(
      [match('src/similar.ts', 0.9, 'src/auth.ts'), match('src/caller.ts', 0.5, 'src/auth.ts', "import { login } from './auth'")],
      ['src/auth.ts']
    )
    expect(related.map((r) => r.path)).toEqual(['src/caller.ts', 'src/similar.ts'])
    expect(related[0].referencesChangedFile).toBe(true)
  })
})

describe('measureContext', () => {
  it('compares retrieved context against sending the whole codebase', () => {
    const m = measureContext('d'.repeat(400), 'e'.repeat(400), 7200)
    expect(m.retrievedTokens).toBe(200)
    expect(m.fullCodebaseTokens).toBe(1900)
    expect(m.reductionPct).toBe(89.5)
  })

  it('handles an empty codebase', () => {
    expect(measureContext('', '', 0).reductionPct).toBe(0)
  })
})

describe('formatPrComment', () => {
  it('renders risk, impacted files and checklist as markdown', () => {
    const report: PrImpactReport = {
      summary: 'Changes the auth flow.',
      risk: 'high',
      riskReasons: ['Session handling changed in src/auth.ts'],
      impactedAreas: [{ file: 'src/caller.ts', reason: 'calls login()' }],
      suggestedTests: ['Login with an expired session'],
      reviewerChecklist: ['Check token refresh'],
    }
    const diff = summarizeDiff([diffFile('src/auth.ts', 10)], 'a', 'b')
    const out = formatPrComment(report, diff, { retrievedTokens: 100, fullCodebaseTokens: 1000, reductionPct: 90 })
    expect(out).toContain('🔴 RepoMax PR impact: high risk')
    expect(out).toContain('`src/caller.ts`: calls login()')
    expect(out).toContain('- [ ] Check token refresh')
    expect(out).not.toContain('full report')

    const linked = formatPrComment(report, diff, { retrievedTokens: 100, fullCodebaseTokens: 1000, reductionPct: 90 }, 'https://x.test/pr-impact?repo=a%2Fb&pr=1')
    expect(linked).toContain('[full report](https://x.test/pr-impact?repo=a%2Fb&pr=1)')
  })
})
