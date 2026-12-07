import OpenAI from 'openai'
import { ghFetch } from './github'
import { cosineSimilarity } from './matching-engine'

// Retrieval-augmented generation over a repo's actual source code.
//
// Problem it solves: the scoring prompt otherwise only sees the README, a
// sampled file tree, dependency names and commit subjects — so a repo with
// solid code and a weak README gets judged on the README. Sending the whole
// codebase to the model is too slow/expensive and blows the context window,
// so we retrieve only the chunks most relevant to what each score category
// judges, and add those to the prompt.
//
// Pipeline (per analysis, in memory — no vector DB needed at this scale):
//   select files → fetch contents → chunk by lines → embed chunks + queries
//   → cosine top-k per query → dedupe → format as prompt evidence
//
// The pure pieces (selection, chunking, ranking, formatting) are exported and
// unit tested; retrieveCodeEvidence is the thin I/O wrapper around them.

const EMBEDDING_MODEL = 'text-embedding-3-small'
const MAX_FILES = 12
const MAX_FILE_BYTES = 30_000
const MAX_CHUNKS = 150
const CHUNK_EMBED_CHAR_LIMIT = 6000 // keeps every input well under the 8k-token embedding limit
const TOP_K_PER_QUERY = 3
const EVIDENCE_CHAR_BUDGET = 9000

let _client: OpenAI | null = null
function getClient() {
  if (!_client) _client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  return _client
}

export interface CodeChunk {
  path: string
  startLine: number
  endLine: number
  text: string
}

export interface RetrievedChunk extends CodeChunk {
  query: string
  similarity: number
}

/** One retrieval query per score category that benefits from seeing real code. */
export const RETRIEVAL_QUERIES: readonly string[] = [
  'core application logic, architecture, data flow, API route handlers, database queries, external service integration',
  'unit tests, integration tests, assertions, mocks, error handling, input validation',
  'application entrypoint, server startup, configuration, environment variables, build and run setup',
]

const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|py|go|rs|java|kt|rb|php|cs|c|cpp|swift|scala|sql|vue|svelte)$/i
const EXCLUDED = [
  /(^|\/)(node_modules|dist|build|out|\.next|vendor|coverage|__pycache__|\.venv|venv|target)\//,
  /\.min\.js$/,
  /\.d\.ts$/,
  /(^|\/)(package-lock|yarn|pnpm-lock)\./,
  /\.(generated|gen)\./,
]
const ENTRYPOINT_NAME = /(^|\/)(index|main|app|server|route|api|handler|service|cli)\.[a-z]+$/i

export function isRetrievableSource(path: string): boolean {
  return SOURCE_EXT.test(path) && !EXCLUDED.some((re) => re.test(path))
}

/**
 * Pick which files to index: files changed in the triggering push first
 * (that's what the re-analysis is about), then likely entrypoints, then
 * shallower paths. Deterministic so results are stable across runs.
 */
export function selectFilesForRetrieval(allPaths: string[], priority: string[] = [], max = MAX_FILES): string[] {
  const candidates = allPaths.filter(isRetrievableSource)
  const candidateSet = new Set(candidates)
  const picked = priority.filter((p) => candidateSet.has(p))
  const pickedSet = new Set(picked)

  const rest = candidates
    .filter((p) => !pickedSet.has(p))
    .sort((a, b) => {
      const ea = ENTRYPOINT_NAME.test(a) ? 0 : 1
      const eb = ENTRYPOINT_NAME.test(b) ? 0 : 1
      if (ea !== eb) return ea - eb
      const da = a.split('/').length
      const db = b.split('/').length
      if (da !== db) return da - db
      return a.localeCompare(b)
    })

  return [...picked, ...rest].slice(0, max)
}

/** Fixed-size line windows with overlap, so a function split at a boundary still appears whole in one chunk. */
export function chunkFile(path: string, content: string, linesPerChunk = 60, overlap = 10): CodeChunk[] {
  if (overlap >= linesPerChunk) throw new Error('overlap must be smaller than linesPerChunk')
  const lines = content.split('\n')
  const chunks: CodeChunk[] = []
  const stride = linesPerChunk - overlap
  for (let start = 0; start < lines.length; start += stride) {
    const slice = lines.slice(start, start + linesPerChunk)
    const text = slice.join('\n')
    if (text.trim().length > 0) {
      chunks.push({ path, startLine: start + 1, endLine: start + slice.length, text })
    }
    if (start + linesPerChunk >= lines.length) break
  }
  return chunks
}

/** Top-k chunks per query by cosine similarity, deduplicated across queries (first/best query wins). */
export function rankChunks(
  chunks: CodeChunk[],
  chunkEmbeddings: number[][],
  queries: readonly string[],
  queryEmbeddings: number[][],
  k = TOP_K_PER_QUERY
): RetrievedChunk[] {
  const seen = new Set<string>()
  const out: RetrievedChunk[] = []
  queries.forEach((query, qi) => {
    const scored = chunks
      .map((c, ci) => ({ ...c, query, similarity: cosineSimilarity(queryEmbeddings[qi], chunkEmbeddings[ci]) }))
      .sort((a, b) => b.similarity - a.similarity)
    let taken = 0
    for (const c of scored) {
      if (taken >= k) break
      const id = `${c.path}:${c.startLine}`
      if (seen.has(id)) continue
      seen.add(id)
      out.push(c)
      taken++
    }
  })
  return out
}

export function formatCodeEvidence(chunks: RetrievedChunk[], budget = EVIDENCE_CHAR_BUDGET): string {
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

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

async function fetchSourcePaths(owner: string, repo: string, ref: string): Promise<string[]> {
  const res = await ghFetch(`/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`)
  if (!res.ok) return []
  const data = (await res.json()) as { tree?: Array<{ path: string; type: string; size?: number }> }
  return (data.tree ?? [])
    .filter((n) => n.type === 'blob' && (n.size ?? 0) <= MAX_FILE_BYTES)
    .map((n) => n.path)
}

async function fetchFileText(owner: string, repo: string, path: string, ref: string): Promise<string | null> {
  try {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    const res = await ghFetch(`/repos/${owner}/${repo}/contents/${encoded}?ref=${ref}`)
    if (!res.ok) return null
    const data = (await res.json()) as { content?: string; encoding?: string }
    if (data.encoding !== 'base64' || !data.content) return null
    return Buffer.from(data.content, 'base64').toString('utf-8')
  } catch {
    return null
  }
}

export interface CodeEvidenceResult {
  evidence: string
  filesIndexed: number
  chunksIndexed: number
  retrieved: Array<{ path: string; startLine: number; endLine: number; similarity: number }>
}

export async function retrieveCodeEvidence(
  owner: string,
  repo: string,
  ref: string,
  priorityPaths: string[] = []
): Promise<CodeEvidenceResult> {
  const empty: CodeEvidenceResult = { evidence: '', filesIndexed: 0, chunksIndexed: 0, retrieved: [] }

  const allPaths = await fetchSourcePaths(owner, repo, ref)
  const files = selectFilesForRetrieval(allPaths, priorityPaths)
  if (files.length === 0) return empty

  const contents = await Promise.all(files.map((p) => fetchFileText(owner, repo, p, ref)))
  const chunks = files
    .flatMap((p, i) => (contents[i] ? chunkFile(p, contents[i]!) : []))
    .slice(0, MAX_CHUNKS)
  if (chunks.length === 0) return empty

  // One embeddings call for chunks + queries together (API accepts up to 2048 inputs).
  const inputs = [
    ...chunks.map((c) => `File: ${c.path}\n${c.text}`.slice(0, CHUNK_EMBED_CHAR_LIMIT)),
    ...RETRIEVAL_QUERIES,
  ]
  const res = await getClient().embeddings.create({ model: EMBEDDING_MODEL, input: inputs })
  const vectors = [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding)
  const chunkVectors = vectors.slice(0, chunks.length)
  const queryVectors = vectors.slice(chunks.length)

  const ranked = rankChunks(chunks, chunkVectors, RETRIEVAL_QUERIES, queryVectors)

  return {
    evidence: formatCodeEvidence(ranked),
    filesIndexed: files.length,
    chunksIndexed: chunks.length,
    retrieved: ranked.map(({ path, startLine, endLine, similarity }) => ({ path, startLine, endLine, similarity })),
  }
}
