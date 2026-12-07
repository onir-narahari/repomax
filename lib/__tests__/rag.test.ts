import { describe, expect, it } from 'vitest'
import { chunkFile, dedupeChunks, formatCodeEvidence, isRetrievableSource, selectFilesForRetrieval } from '../rag'

describe('isRetrievableSource', () => {
  it('accepts source files and rejects vendored, generated and minified code', () => {
    expect(isRetrievableSource('src/app.ts')).toBe(true)
    expect(isRetrievableSource('api/main.py')).toBe(true)
    expect(isRetrievableSource('node_modules/x/index.js')).toBe(false)
    expect(isRetrievableSource('dist/bundle.min.js')).toBe(false)
    expect(isRetrievableSource('types/index.d.ts')).toBe(false)
    expect(isRetrievableSource('README.md')).toBe(false)
  })
})

describe('selectFilesForRetrieval', () => {
  const paths = ['src/deep/nested/util.ts', 'src/helpers.ts', 'src/index.ts', 'README.md', 'src/feature.ts']

  it('puts priority files first, then entrypoints, then shallower paths', () => {
    expect(selectFilesForRetrieval(paths, ['src/feature.ts'], 10)).toEqual([
      'src/feature.ts',
      'src/index.ts',
      'src/helpers.ts',
      'src/deep/nested/util.ts',
    ])
  })

  it('ignores priority paths that are not source and respects the cap', () => {
    expect(selectFilesForRetrieval(paths, ['README.md'], 2)).toEqual(['src/index.ts', 'src/feature.ts'])
  })
})

describe('chunkFile', () => {
  const content = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`).join('\n')

  it('produces overlapping line windows that cover the whole file', () => {
    expect(chunkFile('a.ts', content, 10, 2).map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 10],
      [9, 18],
      [17, 25],
    ])
  })

  it('returns one chunk for a short file and none for a blank one', () => {
    expect(chunkFile('a.ts', 'x\ny', 10, 2)).toHaveLength(1)
    expect(chunkFile('a.ts', '   ', 10, 2)).toHaveLength(0)
  })

  it('rejects an overlap as large as the chunk', () => {
    expect(() => chunkFile('a.ts', content, 10, 10)).toThrow()
  })
})

describe('dedupeChunks', () => {
  it('keeps the first occurrence of each file + start line', () => {
    const a = { path: 'a.ts', startLine: 1, endLine: 5, text: 'first' }
    const dupe = { ...a, text: 'second' }
    const b = { path: 'b.ts', startLine: 1, endLine: 5, text: 'b' }
    expect(dedupeChunks([a, dupe, b])).toEqual([a, b])
  })
})

describe('formatCodeEvidence', () => {
  it('labels chunks with path and lines and stops at the char budget', () => {
    const chunk = { path: 'a.ts', startLine: 3, endLine: 4, text: 'x'.repeat(50) }
    const out = formatCodeEvidence([chunk, { ...chunk, path: 'b.ts' }], 100)
    expect(out).toContain('// a.ts (lines 3-4)')
    expect(out).not.toContain('b.ts')
  })
})
