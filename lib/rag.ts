// Retrieval-augmented generation over a repo's source code.
//
// Problem: an LLM can't read a whole codebase — it's slow, expensive and
// overflows the context window. So we index the code once (lib/code-index.ts:
// chunks + embeddings in pgvector) and, per question, retrieve only the
// handful of chunks most similar to it. Those chunks are added to the prompt
// as evidence ("augmented generation").
//
// This file holds the pure building blocks (which files are code, how files
// are chunked, how retrieved chunks are formatted) plus the retrieval used by
// the repo-scoring pipeline. PR-specific retrieval lives in lib/pr-impact.ts.

import { embedTexts, searchCodeChunks, type MatchedChunk } from './code-index'

export interface CodeChunk {
  path: string
  startLine: number
  endLine: number
  text: string
}

const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|py|go|rs|java|kt|rb|php|cs|c|cpp|swift|scala|sql|vue|svelte)$/i
const EXCLUDED = [
  /(^|\/)(node_modules|dist|build|out|\.next|vendor|coverage|__pycache__|\.venv|venv|target)\//,
  /\.min\.js$/,
  /\.d\.ts$/,
  /\.(generated|gen)\./,
]
const ENTRYPOINT_NAME = /(^|\/)(index|main|app|server|route|api|handler|service|cli)\.[a-z]+$/i

export function isRetrievableSource(path: string): boolean {
  return SOURCE_EXT.test(path) && !EXCLUDED.some((re) => re.test(path))
}

/**
 * Pick which source files to index when a repo has more than `max`:
 * priority paths first, then likely entrypoints, then shallower paths.
 * Deterministic, so the same repo always indexes the same files.
 */
export function selectFilesForRetrieval(allPaths: string[], priority: string[] = [], max = 1000): string[] {
  const candidates = allPaths.filter(isRetrievableSource)
  const candidateSet = new Set(candidates)
  const picked = priority.filter((p) => candidateSet.has(p))
  const pickedSet = new Set(picked)

  const rest = candidates
    .filter((p) => !pickedSet.has(p))
    .sort((a, b) => {
      const entry = Number(!ENTRYPOINT_NAME.test(a)) - Number(!ENTRYPOINT_NAME.test(b))
      if (entry !== 0) return entry
      const depth = a.split('/').length - b.split('/').length
      if (depth !== 0) return depth
      return a.localeCompare(b)
    })

  return [...picked, ...rest].slice(0, max)
}

/**
 * Fixed-size line windows with overlap, so a function that straddles a
 * boundary still appears whole in at least one chunk.
 */
export function chunkFile(path: string, content: string, linesPerChunk = 60, overlap = 10): CodeChunk[] {
  if (overlap >= linesPerChunk) throw new Error('overlap must be smaller than linesPerChunk')
  const lines = content.split('\n')
  const chunks: CodeChunk[] = []
  const stride = linesPerChunk - overlap
  for (let start = 0; start < lines.length; start += stride) {
    const slice = lines.slice(start, start + linesPerChunk)
    const text = slice.join('\n')
    if (text.trim().length > 0) chunks.push({ path, startLine: start + 1, endLine: start + slice.length, text })
    if (start + linesPerChunk >= lines.length) break
  }
  return chunks
}

/** Drops repeat chunks (same file + start line), keeping the first (best-ranked) occurrence. */
export function dedupeChunks<T extends CodeChunk>(chunks: T[]): T[] {
  const seen = new Set<string>()
  return chunks.filter((c) => {
    const id = `${c.path}:${c.startLine}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

/** Prompt-ready evidence: each chunk labeled with file + line range, cut off at a character budget. */
export function formatCodeEvidence(chunks: CodeChunk[], budget = 9000): string {
  const parts: string[] = []
  let used = 0
  for (const c of chunks) {
    const block = `// ${c.path} (lines ${c.startLine}-${c.endLine})\n${c.text}`
    if (used + block.length > budget) break
    parts.push(block)
    used += block.length
  }
  return parts.join('\n\n')
}

/** One retrieval query per score category that benefits from seeing real code. */
export const RETRIEVAL_QUERIES: readonly string[] = [
  'core application logic, architecture, data flow, API route handlers, database queries, external service integration',
  'unit tests, integration tests, assertions, mocks, error handling, input validation',
  'application entrypoint, server startup, configuration, environment variables, build and run setup',
]
const TOP_K_PER_QUERY = 3

/**
 * Evidence for repo scoring: top-k chunks per category query from the
 * repo's index. The repo must already be indexed (see indexRepoInSteps).
 */
export async function retrieveCodeEvidence(key: string): Promise<{ evidence: string; chunks: MatchedChunk[] }> {
  const queryVectors = await embedTexts([...RETRIEVAL_QUERIES])
  const perQuery = await Promise.all(queryVectors.map((v) => searchCodeChunks(key, v, TOP_K_PER_QUERY)))
  const chunks = dedupeChunks(perQuery.flat())
  return { evidence: formatCodeEvidence(chunks), chunks }
}
