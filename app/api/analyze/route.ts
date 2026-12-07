import { NextRequest, NextResponse, after } from 'next/server'
import { AnalyzeRequestSchema } from '@/lib/schema'
import { parseRepoUrl, fetchRepoContext, fetchHeadSha } from '@/lib/github'
import { generateContent } from '@/lib/prompt'
import { checkRateLimit } from '@/lib/ratelimit'
import { analysisCacheKey, getCachedAnalysis, setCachedAnalysis, getHeadSha, setHeadSha } from '@/lib/analysis-cache'
import type { AnalyzeResponseOutput } from '@/lib/schema'
import { getPostHogClient } from '@/lib/posthog-server'
import { createAdminClient } from '@/lib/supabase-admin'
import type { AppErrorCode } from '@/types'
import { ERROR_FAULT } from '@/types'

export const maxDuration = 60

function errorResponse(code: AppErrorCode, status: number) {
  return NextResponse.json({ error: code }, { status })
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip') ?? 'anonymous'
  const distinctId = req.headers.get('x-posthog-distinct-id') ?? ip
  const { limited } = await checkRateLimit(ip)
  if (limited) {
    getPostHogClient().capture({ distinctId, event: 'repo_score_failed', properties: { error_code: 'RATE_LIMITED', fault: 'system' } })
    after(() => getPostHogClient().flush())
    return errorResponse('RATE_LIMITED', 429)
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return errorResponse('INVALID_URL', 400)
  }

  // Detect non-GitHub URLs before schema validation so we can give a specific error code
  const rawUrl = (body as Record<string, unknown>).repoUrl
  if (typeof rawUrl === 'string') {
    try {
      const host = new URL(rawUrl).hostname
      if (host && host !== 'github.com') {
        getPostHogClient().capture({ distinctId, event: 'repo_score_failed', properties: { error_code: 'NOT_GITHUB_URL', repo_url: rawUrl, fault: 'user' } })
        after(() => getPostHogClient().flush())
        return errorResponse('NOT_GITHUB_URL', 400)
      }
    } catch { /* not a valid URL — schema will reject it as INVALID_URL */ }
  }

  const parsed = AnalyzeRequestSchema.safeParse(body)
  if (!parsed.success) {
    getPostHogClient().capture({ distinctId, event: 'repo_score_failed', properties: { error_code: 'INVALID_URL', repo_url: typeof rawUrl === 'string' ? rawUrl : undefined, fault: 'user' } })
    after(() => getPostHogClient().flush())
    return errorResponse('INVALID_URL', 400)
  }

  const { repoUrl, targetRole } = parsed.data

  let owner: string, repo: string
  try {
    ;({ owner, repo } = parseRepoUrl(repoUrl))
  } catch {
    getPostHogClient().capture({ distinctId, event: 'repo_score_failed', properties: { error_code: 'INVALID_URL', repo_url: repoUrl, fault: 'user' } })
    after(() => getPostHogClient().flush())
    return errorResponse('INVALID_URL', 400)
  }

  const GITHUB_CODES: AppErrorCode[] = ['NOT_FOUND', 'PRIVATE_REPO', 'EMPTY_REPO', 'REPO_BLOCKED', 'GITHUB_RATE_LIMITED', 'GITHUB_ERROR']
  const LLM_CODES: AppErrorCode[] = ['LLM_ERROR', 'LLM_TIMEOUT', 'LLM_PARSE_ERROR']

  const statusMap: Record<AppErrorCode, number> = {
    INVALID_URL: 400,
    NOT_GITHUB_URL: 400,
    NOT_FOUND: 404,
    PRIVATE_REPO: 403,
    EMPTY_REPO: 422,
    REPO_BLOCKED: 451,
    RATE_LIMITED: 429,
    GITHUB_RATE_LIMITED: 429,
    GITHUB_ERROR: 502,
    LLM_ERROR: 502,
    LLM_TIMEOUT: 504,
    LLM_PARSE_ERROR: 502,
    UNKNOWN: 500,
  }

  // Shared by the cache-hit and fresh paths so every successful scan is
  // tracked and saved the same way.
  function recordSuccess(result: AnalyzeResponseOutput, cached: boolean) {
    const score = result.repoScore
    getPostHogClient().capture({
      distinctId,
      event: 'repo_scored',
      properties: {
        repo_url: repoUrl,
        repo_owner: owner,
        repo_name: repo,
        target_role: targetRole ?? null,
        score_total: score?.total ?? null,
        cached,
      },
    })
    after(async () => {
      const { error } = await createAdminClient().from('repo_scores').insert({
        user_id: null,
        repo_url: repoUrl,
        repo_name: repo,
        score: score?.total ?? null,
        label: score?.label ?? null,
        summary: score?.summary ?? null,
        result,
      })
      if (error) console.error('[RepoMax] repo_scores insert failed:', error)
      await getPostHogClient().flush()
    })
    return NextResponse.json(result)
  }

  // Redis cache keyed by HEAD commit SHA: same commit = same analysis, so a
  // hit skips GitHub fetches and both LLM calls. The SHA itself comes from a
  // Redis pointer when we have one (see lib/analysis-cache.ts), so a repeat
  // scan is Redis-only. Fails open (no cache) if no SHA can be found.
  let sha = await getHeadSha(owner, repo)
  if (!sha) {
    const fresh = await fetchHeadSha(owner, repo)
    if (fresh) after(() => setHeadSha(owner, repo, fresh, 'scan'))
    sha = fresh
  }
  const cacheKey = sha ? analysisCacheKey(owner, repo, sha, targetRole) : null
  if (cacheKey) {
    const cached = await getCachedAnalysis(cacheKey)
    if (cached) return recordSuccess(cached, true)
  }

  let repoContext
  try {
    repoContext = await fetchRepoContext(owner, repo)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UNKNOWN'
    const code: AppErrorCode = GITHUB_CODES.includes(msg as AppErrorCode) ? (msg as AppErrorCode) : 'UNKNOWN'
    getPostHogClient().capture({ distinctId, event: 'repo_score_failed', properties: { error_code: code, repo_url: repoUrl, fault: ERROR_FAULT[code] } })
    after(() => getPostHogClient().flush())
    return errorResponse(code, statusMap[code])
  }

  try {
    const result = await generateContent(repoContext, targetRole)
    if (cacheKey) after(() => setCachedAnalysis(cacheKey, result))
    return recordSuccess(result, false)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UNKNOWN'
    const code: AppErrorCode = LLM_CODES.includes(msg as AppErrorCode) ? (msg as AppErrorCode) : 'LLM_ERROR'
    console.error('[RepoMax] LLM error:', code, err)
    getPostHogClient().capture({ distinctId, event: 'repo_score_failed', properties: { error_code: code, repo_url: repoUrl, fault: 'system' } })
    after(() => getPostHogClient().flush())
    return errorResponse(code, statusMap[code])
  }
}
