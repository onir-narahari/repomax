import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { AnalyzeRequestSchema } from '@/lib/schema'
import { addUserCourse, cancelClaim, claimCourse, courseId, getCourse, getProgress, isBuilding, isStale, refundFailedCourse, saveCourse } from '@/lib/course-store'
import { fetchHeadSha, fetchMetadata, parseRepoUrl } from '@/lib/github'
import { inngest } from '@/lib/inngest/client'
import { toLesson } from '@/lib/lesson'
import { checkRateLimit } from '@/lib/ratelimit'
import { createClient } from '@/lib/supabase-server'

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

const GITHUB_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  PRIVATE_REPO: 403,
  EMPTY_REPO: 422,
  REPO_BLOCKED: 451,
  GITHUB_RATE_LIMITED: 429,
}

async function signedInUser() {
  const { data } = await (await createClient()).auth.getUser()
  return data.user
}

const CourseRequestSchema = AnalyzeRequestSchema.pick({ repoUrl: true }).extend({ update: z.boolean().optional() })

// POST /api/course { repoUrl, update? }
// Makes sure the repo has a course: 200 when there already is one, 202 when
// it's being generated. An existing course is reused even if the repo has newer
// commits, unless `update` is set. Signed-in users only, and new courses are
// limited (see course-store): each one costs dozens of AI calls.
export async function POST(req: NextRequest) {
  const user = await signedInUser()
  if (!user) return fail('NOT_SIGNED_IN', 401)
  if ((await checkRateLimit(`course:${user.id}`)).limited) return fail('RATE_LIMITED', 429)

  const parsed = CourseRequestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return fail('INVALID_URL', 400)
  const { owner, repo } = parseRepoUrl(parsed.data.repoUrl)

  const found = async (status: 'ready' | 'building') => {
    await addUserCourse(user.id, owner, repo)
    return NextResponse.json({ status }, { status: status === 'ready' ? 200 : 202 })
  }

  try {
    const latest = await getCourse(owner, repo)
    if (!parsed.data.update && (await getCourse(owner, repo, { status: 'ready' }))) return await found('ready')
    if (latest && isBuilding(latest)) return await found('building')

    try {
      await fetchMetadata(owner, repo) // rejects private, missing and empty repos
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      return code in GITHUB_STATUS ? fail(code, GITHUB_STATUS[code]) : fail('GITHUB_ERROR', 502)
    }
    const sha = await fetchHeadSha(owner, repo)
    if (!sha) return fail('GITHUB_ERROR', 502)
    if ((await getCourse(owner, repo, { sha }))?.status === 'ready') return await found('ready')

    // A build that died without a word never gave its free course back, so do it now.
    if (latest && isStale(latest)) await refundFailedCourse(owner, repo, latest.commit_sha)
    const claim = await claimCourse(user.id, owner, repo, sha)
    if ('refused' in claim) return fail(claim.refused, 429)

    await saveCourse(owner, repo, sha, { status: 'generating' })
    try {
      await inngest.send({ name: 'course/requested', data: { owner, repo, sha } })
    } catch (err) {
      await saveCourse(owner, repo, sha, { status: 'failed', error: 'QUEUE_ERROR' })
      await cancelClaim(claim.id) // nothing was generated
      throw err
    }
    return await found('building')
  } catch (err) {
    console.error('[RepoMax] course request failed:', err)
    return fail('COURSE_ERROR', 500)
  }
}

// GET /api/course?repo=owner/name
// Everything the /learn page needs: the lesson, the student's progress, and
// whether a newer version exists or is on its way. Polled while generating.
export async function GET(req: NextRequest) {
  const user = await signedInUser()
  if (!user) return fail('NOT_SIGNED_IN', 401)
  const match = req.nextUrl.searchParams.get('repo')?.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/)
  if (!match) return fail('INVALID_PARAMS', 400)
  const [, owner, repo] = match

  try {
    const latest = await getCourse(owner, repo)
    if (!latest) return NextResponse.json({ status: 'none' })
    const ready = latest.status === 'ready' ? latest : await getCourse(owner, repo, { status: 'ready' })
    if (!ready?.course) {
      return NextResponse.json(isBuilding(latest) ? { status: 'building', build: latest.build } : { status: 'failed', error: latest.error ?? 'TIMED_OUT' })
    }

    const id = courseId(ready)
    const updating = isBuilding(latest)
    const [progress, head] = await Promise.all([getProgress(user.id, owner, repo, id), updating ? null : fetchHeadSha(owner, repo)])
    return NextResponse.json({
      status: 'ready',
      courseId: id,
      lesson: toLesson(ready.course),
      progress,
      updating,
      build: updating ? latest.build : null,
      outdated: !!head && head !== ready.commit_sha,
    })
  } catch (err) {
    console.error('[RepoMax] course read failed:', err)
    return fail('DB_ERROR', 500)
  }
}
