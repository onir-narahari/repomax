import OpenAI from 'openai'
import { ghFetch } from './github'
import { chunkFile, selectFilesForRetrieval, type CodeChunk } from './rag'
import { createAdminClient } from './supabase-admin'

// Persistent code index: source files → line chunks → embeddings in Postgres
// (pgvector, see supabase/migrations/0007). Built incrementally: a file is
// only re-embedded when its git blob SHA changes.
//
// The index is built in batches so it can run as separate Inngest steps
// (lib/inngest/index-repo.ts) — a 1,000-file repo never has to fit inside
// one function invocation's time limit.
//
//   planIndex (pure)      what to embed, what to delete, what to keep
//   indexFileBatch (I/O)  fetch blobs → chunk → embed → write rows
//   searchCodeChunks      vector similarity search via match_code_chunks()

export const MAX_INDEX_FILES = 1000
export const INDEX_BATCH_SIZE = 50
const MAX_FILE_BYTES = 30_000
const EMBEDDING_MODEL = 'text-embedding-3-small'
const EMBED_BATCH = 100 // inputs per embeddings request
const EMBED_CHAR_LIMIT = 6000 // keeps each input under the 8k-token model limit
const FETCH_CONCURRENCY = 8
// Keeps PostgREST requests small: `.in()` filters go in the URL, and each
// chunk row carries a 1,536-float embedding (~30 KB of JSON).
const DB_PATH_BATCH = 100
const DB_INSERT_BATCH = 100

let _client: OpenAI | null = null
function getClient() {
  if (!_client) _client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  return _client
}

/** Index rows are keyed by lowercased 'owner/repo' (GitHub names are case-insensitive). */
export function repoKey(owner: string, repo: string): string {
  return `${owner}/${repo}`.toLowerCase()
}

export interface TreeFile {
  path: string
  sha: string // git blob SHA
  size: number
}

export interface IndexPlan {
  toIndex: TreeFile[] // new or changed files
  toDelete: string[] // indexed before, gone (or deselected) now
  unchanged: number
  totalSelected: number
}

/**
 * Decide what to (re)index. Pure, so the incremental rules are unit tested:
 *   selected + not indexed / different blob SHA → index
 *   indexed + not selected anymore             → delete
 *   indexed + same blob SHA                    → keep as is
 */
export function planIndex(
  tree: TreeFile[],
  existing: Array<{ path: string; blob_sha: string }>,
  maxFiles = MAX_INDEX_FILES
): IndexPlan {
  const eligible = tree.filter((f) => f.size <= MAX_FILE_BYTES)
  const selectedPaths = selectFilesForRetrieval(
    eligible.map((f) => f.path),
    [],
    maxFiles
  )
  const byPath = new Map(eligible.map((f) => [f.path, f]))
  const selected = selectedPaths.map((p) => byPath.get(p)!)
  const existingSha = new Map(existing.map((e) => [e.path, e.blob_sha]))
  const selectedSet = new Set(selectedPaths)

  const toIndex = selected.filter((f) => existingSha.get(f.path) !== f.sha)
  return {
    toIndex,
    toDelete: existing.map((e) => e.path).filter((p) => !selectedSet.has(p)),
    unchanged: selected.length - toIndex.length,
    totalSelected: selected.length,
  }
}

/** Rough token estimate (~4 chars per token for code/English). Same estimator on both sides of any comparison. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 4)
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

/** All blobs in the repo at `ref`, with their git SHAs (one GitHub call). */
export async function fetchTree(owner: string, repo: string, ref: string): Promise<TreeFile[]> {
  const res = await ghFetch(`/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`)
  if (!res.ok) throw new Error(`GITHUB_TREE_FAILED_${res.status}`)
  const data = (await res.json()) as { tree?: Array<{ path: string; type: string; sha: string; size?: number }> }
  return (data.tree ?? [])
    .filter((n) => n.type === 'blob')
    .map((n) => ({ path: n.path, sha: n.sha, size: n.size ?? 0 }))
}

export async function fetchIndexedFiles(key: string): Promise<Array<{ path: string; blob_sha: string }>> {
  const { data, error } = await createAdminClient()
    .from('repo_code_files')
    .select('path, blob_sha')
    .eq('repo', key)
  if (error) throw new Error(`repo_code_files read failed: ${error.message}`)
  return data ?? []
}

export async function deleteIndexedFiles(key: string, paths: string[]): Promise<void> {
  const db = createAdminClient()
  for (let i = 0; i < paths.length; i += DB_PATH_BATCH) {
    const batch = paths.slice(i, i + DB_PATH_BATCH)
    const chunks = await db.from('repo_code_chunks').delete().eq('repo', key).in('path', batch)
    if (chunks.error) throw new Error(`repo_code_chunks delete failed: ${chunks.error.message}`)
    const files = await db.from('repo_code_files').delete().eq('repo', key).in('path', batch)
    if (files.error) throw new Error(`repo_code_files delete failed: ${files.error.message}`)
  }
}

/** File content by blob SHA (content-addressed, so it can't drift from the tree we planned against). */
export async function fetchBlob(owner: string, repo: string, sha: string): Promise<string | null> {
  const res = await ghFetch(`/repos/${owner}/${repo}/git/blobs/${sha}`)
  if (!res.ok) return null
  const data = (await res.json()) as { content?: string; encoding?: string }
  if (data.encoding !== 'base64' || !data.content) return null
  return Buffer.from(data.content, 'base64').toString('utf-8')
}

/** Embeds texts in batches; returns vectors in input order. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  const out: number[][] = []
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH).map((t) => t.slice(0, EMBED_CHAR_LIMIT))
    const res = await getClient().embeddings.create({ model: EMBEDDING_MODEL, input: batch })
    out.push(...[...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding))
  }
  return out
}

/** Runs `fn` over items with at most `limit` in flight — polite to GitHub's API. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * Index one batch of files: fetch → chunk → embed → replace their rows.
 * Idempotent (deletes the files' old chunks before inserting), so an Inngest
 * retry of a half-finished batch is safe.
 */
export async function indexFileBatch(
  owner: string,
  repo: string,
  files: TreeFile[]
): Promise<{ files: number; chunks: number }> {
  const key = repoKey(owner, repo)
  const contents = await mapLimit(files, FETCH_CONCURRENCY, (f) => fetchBlob(owner, repo, f.sha))

  const fetched = files.map((f, i) => ({ file: f, text: contents[i] })).filter((x) => x.text !== null)
  const chunks: CodeChunk[] = fetched.flatMap((x) => chunkFile(x.file.path, x.text!))
  const vectors = await embedTexts(chunks.map((c) => `File: ${c.path}\n${c.text}`))

  await deleteIndexedFiles(key, files.map((f) => f.path))
  const db = createAdminClient()

  const rows = chunks.map((c, i) => ({
    repo: key,
    path: c.path,
    start_line: c.startLine,
    end_line: c.endLine,
    content: c.text,
    embedding: vectors[i],
  }))
  for (let i = 0; i < rows.length; i += DB_INSERT_BATCH) {
    const { error } = await db.from('repo_code_chunks').insert(rows.slice(i, i + DB_INSERT_BATCH))
    if (error) throw new Error(`repo_code_chunks insert failed: ${error.message}`)
  }

  // Record files last: if anything above failed, the file isn't marked
  // indexed and the next run will retry it.
  const { error } = await db.from('repo_code_files').upsert(
    fetched.map((x) => ({ repo: key, path: x.file.path, blob_sha: x.file.sha, char_count: x.text!.length })),
    { onConflict: 'repo,path' }
  )
  if (error) throw new Error(`repo_code_files upsert failed: ${error.message}`)

  return { files: fetched.length, chunks: chunks.length }
}

/** Total characters of indexed code — the "send the whole codebase" baseline for token comparisons. */
export async function indexedCodebaseChars(key: string): Promise<{ files: number; chars: number }> {
  const { data, error } = await createAdminClient().from('repo_code_files').select('char_count').eq('repo', key)
  if (error) throw new Error(`repo_code_files read failed: ${error.message}`)
  return { files: data?.length ?? 0, chars: (data ?? []).reduce((sum, r) => sum + (r.char_count as number), 0) }
}

export interface MatchedChunk extends CodeChunk {
  similarity: number
}

/** Vector similarity search over one repo's index (pgvector cosine distance). */
export async function searchCodeChunks(
  key: string,
  queryEmbedding: number[],
  count: number,
  excludePaths: string[] = []
): Promise<MatchedChunk[]> {
  const { data, error } = await createAdminClient().rpc('match_code_chunks', {
    p_repo: key,
    p_query: queryEmbedding,
    p_count: count,
    p_exclude: excludePaths,
  })
  if (error) throw new Error(`match_code_chunks failed: ${error.message}`)
  return ((data ?? []) as Array<{ path: string; start_line: number; end_line: number; content: string; similarity: number }>).map(
    (r) => ({ path: r.path, startLine: r.start_line, endLine: r.end_line, text: r.content, similarity: r.similarity })
  )
}
