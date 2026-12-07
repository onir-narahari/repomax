import { ghFetch } from './github'

// Code-diff analysis for a push: what changed between two commits, and is it
// worth re-analyzing the repo?
//
// Split into I/O (fetchCompareDiff — one GitHub compare call) and pure logic
// (categorizePath / summarizeDiff / formatDiffForPrompt) so the decision rules
// are unit tested without network access.

export type ChangeCategory = 'docs' | 'tests' | 'ci' | 'dependencies' | 'config' | 'source' | 'assets'

export interface DiffFile {
  filename: string
  status: string // added | modified | removed | renamed | ...
  additions: number
  deletions: number
  patch?: string
}

export interface DiffSummary {
  baseSha: string
  headSha: string
  totalFiles: number
  additions: number
  deletions: number
  byCategory: Record<ChangeCategory, number>
  changedSourceFiles: string[]
  touchesReadme: boolean
  meaningful: boolean
  highlights: string[]
}

const ZERO_SHA = /^0+$/
const MAX_FILES = 50 // bounds the payload we carry between Inngest steps
const MAX_PATCH_CHARS = 3000

const DEPENDENCY_FILES = new Set([
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'requirements.txt',
  'pyproject.toml',
  'poetry.lock',
  'go.mod',
  'go.sum',
  'cargo.toml',
  'cargo.lock',
  'gemfile',
  'gemfile.lock',
])

const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|c|h|cpp|hpp|swift|scala|sql|vue|svelte)$/i
const ASSET_EXT = /\.(png|jpe?g|gif|svg|webp|ico|mp4|mov|woff2?|ttf|otf|pdf)$/i

/** Order matters: a test file is also a source file, CI config is also YAML config. */
export function categorizePath(path: string): ChangeCategory {
  const lower = path.toLowerCase()
  const base = lower.split('/').pop() ?? lower

  if (lower.startsWith('.github/workflows/') || base === '.gitlab-ci.yml' || base === 'jenkinsfile' || lower.startsWith('.circleci/'))
    return 'ci'
  if (DEPENDENCY_FILES.has(base)) return 'dependencies'
  if (/(^|\/)(__tests__|tests?|spec|e2e|cypress)\//.test(lower) || /\.(test|spec)\.[a-z]+$/.test(base) || /^test_.*\.py$/.test(base))
    return 'tests'
  if (base.endsWith('.md') || base.endsWith('.mdx') || base.endsWith('.rst') || lower.startsWith('docs/')) return 'docs'
  if (ASSET_EXT.test(base)) return 'assets'
  if (SOURCE_EXT.test(base)) return 'source'
  return 'config'
}

export function summarizeDiff(files: DiffFile[], baseSha: string, headSha: string): DiffSummary {
  const byCategory: Record<ChangeCategory, number> = {
    docs: 0,
    tests: 0,
    ci: 0,
    dependencies: 0,
    config: 0,
    source: 0,
    assets: 0,
  }
  let additions = 0
  let deletions = 0
  const changedSourceFiles: string[] = []

  for (const f of files) {
    const cat = categorizePath(f.filename)
    byCategory[cat]++
    additions += f.additions
    deletions += f.deletions
    if ((cat === 'source' || cat === 'tests') && f.status !== 'removed') changedSourceFiles.push(f.filename)
  }

  const touchesReadme = files.some((f) => /(^|\/)readme(\.[a-z]+)?$/i.test(f.filename))

  const highlights: string[] = []
  if (touchesReadme) highlights.push('README updated')
  if (byCategory.tests > 0) highlights.push(`${byCategory.tests} test file(s) changed`)
  if (byCategory.ci > 0) highlights.push('CI configuration changed')
  if (byCategory.dependencies > 0) highlights.push('dependencies changed')
  if (byCategory.source > 0) highlights.push(`${byCategory.source} source file(s) changed`)

  // A push that only touches assets/config (or nothing) can't move the score
  // in any category the model judges — skip the expensive re-analysis.
  const meaningful = byCategory.docs + byCategory.tests + byCategory.ci + byCategory.dependencies + byCategory.source > 0

  return {
    baseSha,
    headSha,
    totalFiles: files.length,
    additions,
    deletions,
    byCategory,
    changedSourceFiles,
    touchesReadme,
    meaningful,
    highlights,
  }
}

/** Compact, prompt-ready description of the push, with a few truncated patches. */
export function formatDiffForPrompt(summary: DiffSummary, files: DiffFile[], maxPatches = 5): string {
  const lines: string[] = []
  lines.push(
    `Latest push: ${summary.totalFiles} file(s) changed, +${summary.additions}/-${summary.deletions} (${summary.baseSha.slice(0, 7)}..${summary.headSha.slice(0, 7)})`
  )
  if (summary.highlights.length > 0) lines.push(`Highlights: ${summary.highlights.join('; ')}`)

  const withPatches = files
    .filter((f) => f.patch && ['source', 'tests', 'docs', 'ci'].includes(categorizePath(f.filename)))
    .slice(0, maxPatches)
  for (const f of withPatches) {
    lines.push(`\n--- ${f.filename} (${f.status}, +${f.additions}/-${f.deletions})\n${f.patch!.slice(0, 1500)}`)
  }
  return lines.join('\n')
}

/**
 * Files changed between two commits, via GitHub's compare API.
 * A zero `base` SHA means the branch was just created (no "before"), so we
 * fall back to the single head commit's own diff.
 */
export async function fetchCompareDiff(owner: string, repo: string, base: string, head: string): Promise<DiffFile[]> {
  const path = ZERO_SHA.test(base)
    ? `/repos/${owner}/${repo}/commits/${head}`
    : `/repos/${owner}/${repo}/compare/${base}...${head}`

  const res = await ghFetch(path)
  if (!res.ok) throw new Error(`GITHUB_COMPARE_FAILED_${res.status}`)
  const data = (await res.json()) as { files?: DiffFile[] }

  return (data.files ?? []).slice(0, MAX_FILES).map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions ?? 0,
    deletions: f.deletions ?? 0,
    patch: f.patch?.slice(0, MAX_PATCH_CHARS),
  }))
}
