import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { COURSE_VERSION, type Course } from './course'
import { repoKey } from './code-index'
import { createAdminClient } from './supabase-admin'

// Saved courses, and each student's progress (supabase/migrations/0008). Same
// commit = same course, so a course is generated once and every later visit
// just loads it.

export interface CourseRow {
  repo: string
  commit_sha: string
  status: 'generating' | 'ready' | 'failed'
  course: Course | null
  error: string | null
  build: BuildProgress | null
  updated_at: string
}

/** How far a course that's being generated has got. */
export interface BuildProgress {
  percent: number
  label: string
}

const COLUMNS = 'repo, commit_sha, status, course, error, build, updated_at'
// A run that died without reporting back stops blocking a new try after this.
const STALE_MS = 20 * 60 * 1000

type RowState = Pick<CourseRow, 'status' | 'updated_at'>
export const isStale = (row: RowState) => row.status === 'generating' && Date.now() - Date.parse(row.updated_at) > STALE_MS
export const isBuilding = (row: RowState) => row.status === 'generating' && !isStale(row)
export const courseId = (row: Pick<CourseRow, 'commit_sha'>) => `${COURSE_VERSION}:${row.commit_sha}`

/** The most recent course for a repo, optionally only for one commit or status. */
export async function getCourse(
  owner: string,
  repo: string,
  only: { sha?: string; status?: CourseRow['status'] } = {}
): Promise<CourseRow | null> {
  let query = createAdminClient().from('repo_courses').select(COLUMNS).eq('repo', repoKey(owner, repo)).eq('version', COURSE_VERSION)
  if (only.sha) query = query.eq('commit_sha', only.sha)
  if (only.status) query = query.eq('status', only.status)
  const { data, error } = await query.order('updated_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(`repo_courses read failed: ${error.message}`)
  return data as CourseRow | null
}

export async function saveCourse(
  owner: string,
  repo: string,
  sha: string,
  row: { status: 'generating' } | { status: 'ready'; course: Course } | { status: 'failed'; error: string }
): Promise<void> {
  const { error } = await createAdminClient()
    .from('repo_courses')
    .upsert(
      {
        repo: repoKey(owner, repo),
        commit_sha: sha,
        version: COURSE_VERSION,
        status: row.status,
        course: row.status === 'ready' ? row.course : null,
        error: row.status === 'failed' ? row.error : null,
        build: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'repo,commit_sha,version' }
    )
  if (error) throw new Error(`repo_courses write failed: ${error.message}`)
}

/** Tells the wait screen how far the job is. Never fails the job, and never touches a course that's finished or failed. */
export async function reportBuild(owner: string, repo: string, sha: string, build: BuildProgress): Promise<void> {
  const { error } = await createAdminClient()
    .from('repo_courses')
    .update({ build })
    .eq('repo', repoKey(owner, repo))
    .eq('commit_sha', sha)
    .eq('version', COURSE_VERSION)
    .eq('status', 'generating')
  if (error) console.error('[RepoMax] course progress not saved:', error.message)
}

// ---------------------------------------------------------------------------
// Daily limit
// ---------------------------------------------------------------------------

export const DAILY_COURSES = 2
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Takes one of the student's new courses for the last 24 hours, or returns null
 * when they're used up. Writes first and counts after, so two clicks at once
 * can't both slip through.
 */
export async function claimDailyCourse(userId: string, owner: string, repo: string, sha: string): Promise<string | null> {
  const requests = () => createAdminClient().from('course_requests')
  const id = randomUUID()
  const { error } = await requests().insert({ id, user_id: userId, repo: repoKey(owner, repo), commit_sha: sha, created_at: new Date().toISOString() })
  if (error) throw new Error(`course_requests write failed: ${error.message}`)
  const { data, error: readError } = await requests().select('id').eq('user_id', userId).gte('created_at', new Date(Date.now() - DAY_MS).toISOString())
  if (readError) throw new Error(`course_requests read failed: ${readError.message}`)
  if ((data ?? []).length <= DAILY_COURSES) return id
  await refundDailyCourse(id)
  return null
}

export async function refundDailyCourse(id: string): Promise<void> {
  const { error } = await createAdminClient().from('course_requests').delete().eq('id', id)
  if (error) throw new Error(`course_requests delete failed: ${error.message}`)
}

/** Gives the course back to whoever asked for it, when the failure was ours and not the repo's. */
export async function refundFailedCourse(owner: string, repo: string, sha: string): Promise<void> {
  const { error } = await createAdminClient().from('course_requests').delete().eq('repo', repoKey(owner, repo)).eq('commit_sha', sha)
  if (error) throw new Error(`course_requests delete failed: ${error.message}`)
}

// ---------------------------------------------------------------------------
// Each student's courses
// ---------------------------------------------------------------------------

const marks = z.record(z.string().max(80), z.number().int().min(0).max(100)).refine((r) => Object.keys(r).length <= 100)
export const ProgressSchema = z.object({ done: marks, pos: marks, max: marks, ans: marks })
export type Progress = z.infer<typeof ProgressSchema>

async function writeUserCourse(userId: string, owner: string, repo: string, extra: Record<string, unknown>) {
  const { error } = await createAdminClient()
    .from('user_courses')
    .upsert(
      { user_id: userId, repo: repoKey(owner, repo), repo_name: `${owner}/${repo}`, updated_at: new Date().toISOString(), ...extra },
      { onConflict: 'user_id,repo' }
    )
  if (error) throw new Error(`user_courses write failed: ${error.message}`)
}

/** Puts a course on the student's list. Keeps any progress they already have. */
export const addUserCourse = (userId: string, owner: string, repo: string) => writeUserCourse(userId, owner, repo, {})

export const saveProgress = (
  userId: string,
  owner: string,
  repo: string,
  p: { courseId: string; progress: Progress; lessonsDone: number; lessonsTotal: number }
) => writeUserCourse(userId, owner, repo, { course_id: p.courseId, progress: p.progress, lessons_done: p.lessonsDone, lessons_total: p.lessonsTotal })

/** Progress in exactly this course. An updated course has new cards and answers, so it starts fresh. */
export async function getProgress(userId: string, owner: string, repo: string, id: string): Promise<Progress | null> {
  const { data, error } = await createAdminClient()
    .from('user_courses')
    .select('progress')
    .eq('user_id', userId)
    .eq('repo', repoKey(owner, repo))
    .eq('course_id', id)
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`user_courses read failed: ${error.message}`)
  return (data?.progress as Progress | undefined) ?? null
}

export interface UserCourse {
  repo: string // 'owner/repo'
  status: 'none' | 'building' | 'ready' | 'failed'
  lessonsDone: number
  lessonsTotal: number | null
  buildPercent: number | null // while building
}

export async function listUserCourses(userId: string): Promise<UserCourse[]> {
  const admin = createAdminClient()
  const { data: mine, error } = await admin
    .from('user_courses')
    .select('repo, repo_name, lessons_done, lessons_total')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(100)
  if (error) throw new Error(`user_courses read failed: ${error.message}`)
  if (!mine?.length) return []

  const { data: rows, error: rowsError } = await admin
    .from('repo_courses')
    .select('repo, status, build, updated_at')
    .in('repo', mine.map((m) => m.repo))
    .eq('version', COURSE_VERSION)
    .order('updated_at', { ascending: false })
  if (rowsError) throw new Error(`repo_courses read failed: ${rowsError.message}`)

  return mine.map((m) => {
    const all = ((rows ?? []) as Array<RowState & Pick<CourseRow, 'repo' | 'build'>>).filter((r) => r.repo === m.repo)
    // A finished course stays open while a newer one is being built.
    const status = all.some((r) => r.status === 'ready') ? 'ready' : all.some(isBuilding) ? 'building' : all.length ? 'failed' : 'none'
    return { repo: m.repo_name as string, status, lessonsDone: (m.lessons_done as number) ?? 0, lessonsTotal: (m.lessons_total as number) ?? null, buildPercent: status === 'building' ? (all.find(isBuilding)?.build?.percent ?? 0) : null }
  })
}
