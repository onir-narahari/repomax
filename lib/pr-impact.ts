import OpenAI from 'openai'
import { z } from 'zod'
import { ghFetch } from './github'
import { categorizePath, type DiffFile, type DiffSummary } from './code-diff'
import { embedTexts, estimateTokens, searchCodeChunks, type MatchedChunk } from './code-index'
import { dedupeChunks, formatCodeEvidence } from './rag'

// PR impact agent: given a pull request, work out what else in the codebase
// it can affect, and write a grounded impact report for the reviewer.
//
//   1. fetchPullRequestFiles   the PR's diff (GitHub API)
//   2. findRelatedCode         RAG: embed each changed file's diff, vector-
//                              search the repo index for similar code in
//                              OTHER files → likely cross-file dependencies
//   3. measureContext          tokens sent vs. sending the whole codebase
//   4. generateImpactReport    GPT-4o, forced tool schema, zod-validated
//   5. formatPrComment         markdown for an optional PR comment
//
// Orchestrated as durable steps by lib/inngest/functions.ts.

let _client: OpenAI | null = null
function getClient() {
  if (!_client) _client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  return _client
}

const MAX_PR_FILES = 300 // GitHub's own cap for the PR files API
const MAX_QUERY_FILES = 10 // changed files we search from
const MATCHES_PER_FILE = 4
const MAX_RELATED_FILES = 12
const QUERY_PATCH_CHARS = 2000
const EVIDENCE_BUDGET = 12000

// ---------------------------------------------------------------------------
// 1. PR diff
// ---------------------------------------------------------------------------

export async function fetchPullRequestFiles(owner: string, repo: string, number: number): Promise<DiffFile[]> {
  const files: DiffFile[] = []
  for (let page = 1; files.length < MAX_PR_FILES; page++) {
    const res = await ghFetch(`/repos/${owner}/${repo}/pulls/${number}/files?per_page=100&page=${page}`)
    if (!res.ok) throw new Error(`GITHUB_PR_FILES_FAILED_${res.status}`)
    const batch = (await res.json()) as DiffFile[]
    files.push(
      ...batch.map((f) => ({
        filename: f.filename,
        status: f.status,
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
        patch: f.patch?.slice(0, 3000),
      }))
    )
    if (batch.length < 100) break
  }
  return files.slice(0, MAX_PR_FILES)
}

// ---------------------------------------------------------------------------
// 2. Cross-file dependency retrieval
// ---------------------------------------------------------------------------

/** Changed code files worth searching from: source/tests, not deleted, biggest changes first. */
export function selectQueryFiles(files: DiffFile[], max = MAX_QUERY_FILES): DiffFile[] {
  return files
    .filter((f) => f.status !== 'removed' && f.patch && ['source', 'tests'].includes(categorizePath(f.filename)))
    .sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions))
    .slice(0, max)
}

/** The text we embed for a changed file: its path plus the start of its diff. */
export function queryTextForFile(f: DiffFile): string {
  return `File: ${f.filename}\n${(f.patch ?? '').slice(0, QUERY_PATCH_CHARS)}`
}

/** Module name a file is imported by: 'src/lib/auth.ts' → 'auth', 'pkg/db/__init__.py' → 'db'. */
export function moduleName(path: string): string {
  const parts = path.split('/')
  const base = parts[parts.length - 1].replace(/\.[^.]+$/, '')
  return (base === 'index' || base === '__init__') && parts.length > 1 ? parts[parts.length - 2] : base
}

const GENERIC_MODULES = new Set([
  'route', 'page', 'layout', 'client', 'server', 'index', 'main', 'app', 'utils', 'util', 'helpers',
  'types', 'config', 'constants', 'functions', 'api', 'lib', 'test', 'tests', 'setup', 'readme',
])

export interface RelatedFile {
  path: string
  similarity: number // best cosine similarity of any of its chunks
  relatedTo: string[] // changed files whose diff retrieved it
  referencesChangedFile: boolean // its code mentions a changed module by name
}

export interface MatchWithSource extends MatchedChunk {
  queryFile: string
}

/**
 * Groups retrieved chunks by file and ranks files by best similarity.
 * A file whose retrieved code also names a changed module (an import or a
 * call) is a stronger dependency signal than similarity alone, so it's
 * flagged and ranked first.
 */
export function groupRelatedFiles(matches: MatchWithSource[], changedPaths: string[], max = MAX_RELATED_FILES): RelatedFile[] {
  // Skip names too short or too generic to signal a real dependency
  // ('db', 'route', 'client'... appear in half of any codebase).
  const modules = [...new Set(changedPaths.map(moduleName))].filter((m) => m.length >= 3 && !GENERIC_MODULES.has(m.toLowerCase()))
  const byPath = new Map<string, RelatedFile>()

  for (const m of matches) {
    const entry = byPath.get(m.path) ?? { path: m.path, similarity: 0, relatedTo: [], referencesChangedFile: false }
    entry.similarity = Math.max(entry.similarity, m.similarity)
    if (!entry.relatedTo.includes(m.queryFile)) entry.relatedTo.push(m.queryFile)
    if (modules.some((mod) => new RegExp(`\\b${mod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(m.text))) {
      entry.referencesChangedFile = true
    }
    byPath.set(m.path, entry)
  }

  return [...byPath.values()]
    .sort((a, b) => Number(b.referencesChangedFile) - Number(a.referencesChangedFile) || b.similarity - a.similarity)
    .slice(0, max)
}

export async function findRelatedCode(key: string, files: DiffFile[]) {
  const queryFiles = selectQueryFiles(files)
  if (queryFiles.length === 0) return { related: [] as RelatedFile[], evidence: '' }

  // Exclude every file the PR touches: we want code it might affect elsewhere.
  const changedPaths = files.map((f) => f.filename)
  const vectors = await embedTexts(queryFiles.map(queryTextForFile))
  const perFile = await Promise.all(
    vectors.map(async (v, i) =>
      (await searchCodeChunks(key, v, MATCHES_PER_FILE, changedPaths)).map((m) => ({ ...m, queryFile: queryFiles[i].filename }))
    )
  )
  const matches = perFile.flat().sort((a, b) => b.similarity - a.similarity)
  const related = groupRelatedFiles(matches, changedPaths)
  const relatedSet = new Set(related.map((r) => r.path))
  const evidence = formatCodeEvidence(dedupeChunks(matches.filter((m) => relatedSet.has(m.path))), EVIDENCE_BUDGET)
  return { related, evidence }
}

// ---------------------------------------------------------------------------
// 3. Token accounting — measured, not assumed
// ---------------------------------------------------------------------------

export interface ContextMetrics {
  retrievedTokens: number // diff + retrieved code we actually send
  fullCodebaseTokens: number // diff + every indexed file (the no-retrieval alternative)
  reductionPct: number
}

export function measureContext(diffPrompt: string, evidence: string, codebaseChars: number): ContextMetrics {
  const retrievedTokens = estimateTokens(diffPrompt.length + evidence.length)
  const fullCodebaseTokens = estimateTokens(diffPrompt.length + codebaseChars)
  const reductionPct = fullCodebaseTokens > 0 ? Math.round((1 - retrievedTokens / fullCodebaseTokens) * 1000) / 10 : 0
  return { retrievedTokens, fullCodebaseTokens, reductionPct }
}

// ---------------------------------------------------------------------------
// 4. LLM report
// ---------------------------------------------------------------------------

export const PrImpactReportSchema = z.object({
  summary: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
  riskReasons: z.array(z.string()),
  impactedAreas: z.array(z.object({ file: z.string(), reason: z.string() })),
  suggestedTests: z.array(z.string()),
  reviewerChecklist: z.array(z.string()),
})
export type PrImpactReport = z.infer<typeof PrImpactReportSchema>

const REPORT_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'report_pr_impact',
    description: 'Report the impact of a pull request on the rest of the codebase.',
    parameters: {
      type: 'object',
      required: ['summary', 'risk', 'riskReasons', 'impactedAreas', 'suggestedTests', 'reviewerChecklist'],
      properties: {
        summary: { type: 'string', description: '2-3 sentences: what the PR changes and why it matters.' },
        risk: { type: 'string', enum: ['low', 'medium', 'high'] },
        riskReasons: { type: 'array', items: { type: 'string' }, description: 'Concrete reasons for the risk level, citing files.' },
        impactedAreas: {
          type: 'array',
          description: 'Files OUTSIDE the diff that may break or need changes. Only files present in the related code section.',
          items: {
            type: 'object',
            required: ['file', 'reason'],
            properties: { file: { type: 'string' }, reason: { type: 'string' } },
          },
        },
        suggestedTests: { type: 'array', items: { type: 'string' } },
        reviewerChecklist: { type: 'array', items: { type: 'string' } },
      },
    },
  },
}

const SYSTEM_PROMPT = `You review pull requests for cross-file impact.
You get the PR diff and code excerpts from OTHER files that vector search found related to the changed code.
Rules:
- Ground every claim in the diff or the excerpts. Cite file paths.
- impactedAreas may only name files that appear in the related code section.
- If an excerpt is only superficially similar, leave it out rather than guess.
- No speculation about runtime metrics, users or performance numbers.
Call report_pr_impact.`

export async function generateImpactReport(input: {
  title: string
  diffPrompt: string
  related: RelatedFile[]
  evidence: string
}): Promise<{ report: PrImpactReport; promptTokens: number | null }> {
  const relatedList = input.related
    .map((r) => `- ${r.path} (similarity ${r.similarity.toFixed(2)}${r.referencesChangedFile ? ', references a changed module' : ''}; related to ${r.relatedTo.join(', ')})`)
    .join('\n')

  const user = [
    `PR title: ${input.title}`,
    `\nDIFF:\n---\n${input.diffPrompt}\n---`,
    `\nRELATED FILES (from vector search):\n${relatedList || '(none found)'}`,
    `\nRELATED CODE:\n---\n${input.evidence || '(none)'}\n---`,
  ].join('\n')

  const response = await getClient().chat.completions.create({
    model: 'gpt-4o',
    temperature: 0.2,
    max_tokens: 1500,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: user },
    ],
    tools: [REPORT_TOOL],
    tool_choice: { type: 'function', function: { name: 'report_pr_impact' } },
  })

  const call = response.choices[0]?.message?.tool_calls?.[0]
  if (!call || call.type !== 'function') throw new Error('LLM_ERROR')
  const parsed = PrImpactReportSchema.safeParse(JSON.parse(call.function.arguments))
  if (!parsed.success) throw new Error('LLM_PARSE_ERROR')

  // Enforce the grounding rule in code, not just in the prompt.
  const allowed = new Set(input.related.map((r) => r.path))
  const report = { ...parsed.data, impactedAreas: parsed.data.impactedAreas.filter((a) => allowed.has(a.file)) }

  return { report, promptTokens: response.usage?.prompt_tokens ?? null }
}

// ---------------------------------------------------------------------------
// 5. PR comment (optional)
// ---------------------------------------------------------------------------

export function formatPrComment(report: PrImpactReport, diff: DiffSummary, metrics: ContextMetrics, reportUrl?: string): string {
  const icon = { low: '🟢', medium: '🟡', high: '🔴' }[report.risk]
  const list = (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join('\n') : '- None')
  return [
    `## ${icon} RepoMax PR impact: ${report.risk} risk`,
    report.summary,
    `**Why:**\n${list(report.riskReasons)}`,
    `**Possibly affected outside this diff:**\n${list(report.impactedAreas.map((a) => `\`${a.file}\`: ${a.reason}`))}`,
    `**Suggested tests:**\n${list(report.suggestedTests)}`,
    `**Reviewer checklist:**\n${list(report.reviewerChecklist.map((c) => `[ ] ${c}`))}`,
    `<sub>${diff.totalFiles} files changed (+${diff.additions}/-${diff.deletions}) · context: ${metrics.retrievedTokens.toLocaleString()} tokens vs ${metrics.fullCodebaseTokens.toLocaleString()} for the full codebase (${metrics.reductionPct}% less)${reportUrl ? ` · [full report](${reportUrl})` : ''}</sub>`,
  ].join('\n\n')
}

/** Posts the report as a PR comment. Never throws: a failed comment shouldn't fail the analysis. */
export async function postPrComment(owner: string, repo: string, number: number, body: string): Promise<boolean> {
  if (!process.env.GITHUB_TOKEN) return false
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${number}/comments`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ body }),
    })
    return res.ok
  } catch {
    return false
  }
}

