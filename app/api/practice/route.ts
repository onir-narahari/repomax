import { NextRequest, NextResponse } from 'next/server'
import { AnalyzeRequestSchema } from '@/lib/schema'
import { fetchHeadSha, fetchMetadata, parseRepoUrl } from '@/lib/github'
import { preparePractice } from '@/lib/practice'
import { claimPractice, failPractice, getAllowance, getPractice, latestPractice, savePracticeQuestions, statusOf, toView } from '@/lib/practice-store'
import { checkRateLimit } from '@/lib/ratelimit'
import { createClient } from '@/lib/supabase-server'

export const maxDuration = 120 // reads the repo and writes the questions, usually about 15 seconds

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

const REPO_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  PRIVATE_REPO: 403,
  EMPTY_REPO: 422,
  NO_SOURCE_CODE: 422,
  REPO_BLOCKED: 451,
  GITHUB_RATE_LIMITED: 429,
  GITHUB_ERROR: 502,
}

async function signedInUser() {
  const { data } = await (await createClient()).auth.getUser()
  return data.user
}

// POST /api/practice { repoUrl }
// Starts a practice on any public repo; it doesn't need a course. One that
// was started and not finished is handed back instead of using up another.
export async function POST(req: NextRequest) {
  const user = await signedInUser()
  if (!user) return fail('NOT_SIGNED_IN', 401)
  if ((await checkRateLimit(`practice:${user.id}`)).limited) return fail('RATE_LIMITED', 429)
  const parsed = AnalyzeRequestSchema.pick({ repoUrl: true }).safeParse(await req.json().catch(() => null))
  if (!parsed.success) return fail('INVALID_URL', 400)
  const { owner, repo } = parseRepoUrl(parsed.data.repoUrl)

  try {
    const latest = await latestPractice(user.id, owner, repo)
    if (latest && !['graded', 'failed'].includes(statusOf(latest))) return NextResponse.json({ practice: toView(latest) })

    let sha: string | null
    try {
      await fetchMetadata(owner, repo) // rejects private, missing and empty repos
      sha = await fetchHeadSha(owner, repo)
    } catch (err) {
      const code = err instanceof Error && err.message in REPO_STATUS ? err.message : 'GITHUB_ERROR'
      return fail(code, REPO_STATUS[code])
    }
    if (!sha) return fail('GITHUB_ERROR', 502)

    const claim = await claimPractice(user.id, owner, repo)
    if ('refused' in claim) return fail(claim.refused, 429)
    try {
      await savePracticeQuestions(claim.id, await preparePractice(owner, repo, sha))
    } catch (err) {
      await failPractice(claim.id) // gives the free one back
      const code = err instanceof Error ? err.message : ''
      if (code in REPO_STATUS) return fail(code, REPO_STATUS[code])
      throw err
    }
    const made = await getPractice(claim.id, user.id)
    return made ? NextResponse.json({ practice: toView(made) }) : fail('PRACTICE_ERROR', 500)
  } catch (err) {
    console.error('[RepoMax] practice start failed:', err)
    return fail('PRACTICE_ERROR', 500)
  }
}

// GET /api/practice?repo=owner/name
// The student's latest practice on this repo, and when they can start another.
export async function GET(req: NextRequest) {
  const user = await signedInUser()
  if (!user) return fail('NOT_SIGNED_IN', 401)
  const match = req.nextUrl.searchParams.get('repo')?.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/)
  if (!match) return fail('INVALID_PARAMS', 400)
  try {
    const [latest, allowance] = await Promise.all([latestPractice(user.id, match[1], match[2]), getAllowance(user.id)])
    return NextResponse.json({ practice: latest && statusOf(latest) !== 'failed' ? toView(latest) : null, ...allowance })
  } catch (err) {
    console.error('[RepoMax] practice read failed:', err)
    return fail('DB_ERROR', 500)
  }
}
