import { randomUUID } from 'node:crypto'
import { repoKey } from './code-index'
import type { Sources } from './course'
import { within } from './course-store'
import type { PracticeGrade, Question } from './practice'
import { createAdminClient } from './supabase-admin'

// Saved practice interviews (supabase/migrations/0009) and their limits.

export type PracticeStatus = 'writing' | 'ready' | 'grading' | 'graded' | 'failed'
export interface PracticeRow {
  id: string
  user_id: string
  repo: string
  repo_name: string
  status: PracticeStatus
  questions: Question[] | null
  evidence: Sources | null
  keywords: string[] | null
  answer_1: string | null
  answer_2: string | null
  answer_3: string | null
  transcriptions: number
  grade: PracticeGrade | null
  created_at: string
  updated_at: string
}
export type AnswerNumber = 1 | 2 | 3

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
const DAILY_TRIES = 5 // per student, counting ones that failed and didn't use up the free one
const MAX_TRANSCRIPTIONS = 8 // per practice: three answers, a redo of each, and a little room
// A request that died without reporting back stops blocking after this. Longer than the routes may run.
const STALE_MS = 3 * 60 * 1000

const envLimit = (name: string, fallback: number) => {
  const set = Number(process.env[name] || NaN)
  return Number.isInteger(set) && set >= 0 ? set : fallback
}
const weeklyPractices = () => envLimit('PRACTICE_WEEKLY_LIMIT', 1) // per student
/** Across the whole site, so there's a ceiling on what OpenAI can cost us. */
const siteDailyPractices = () => envLimit('PRACTICE_DAILY_CAP', 200)

const table = () => createAdminClient().from('practices')
const now = () => new Date().toISOString()
type State = Pick<PracticeRow, 'status' | 'updated_at'>
const isStale = (r: State) => Date.now() - Date.parse(r.updated_at) > STALE_MS

/** What the row really is, once a request that died is allowed for. */
export function statusOf(r: State): PracticeStatus {
  if (r.status === 'writing' && isStale(r)) return 'failed'
  if (r.status === 'grading' && isStale(r)) return 'ready'
  return r.status
}
export const answersOf = (r: PracticeRow) => [r.answer_1, r.answer_2, r.answer_3]

/** The student's latest practice on a repo. */
export async function latestPractice(userId: string, owner: string, repo: string): Promise<PracticeRow | null> {
  const { data, error } = await table().select('*').eq('user_id', userId).eq('repo', repoKey(owner, repo)).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw new Error(`practices read failed: ${error.message}`)
  return data as PracticeRow | null
}

export async function getPractice(id: string, userId: string): Promise<PracticeRow | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null // Postgres refuses anything else
  const { data, error } = await table().select('*').eq('id', id).eq('user_id', userId).limit(1).maybeSingle()
  if (error) throw new Error(`practices read failed: ${error.message}`)
  return data as PracticeRow | null
}

type Recent = Pick<PracticeRow, 'id' | 'repo_name' | 'status' | 'created_at' | 'updated_at'>
async function recentPractices(userId: string): Promise<Recent[]> {
  const { data, error } = await table().select('id, repo_name, status, created_at, updated_at').eq('user_id', userId).gte('created_at', new Date(Date.now() - WEEK_MS).toISOString())
  if (error) throw new Error(`practices read failed: ${error.message}`)
  return (data ?? []) as Recent[]
}

export interface Allowance {
  nextAt: string | null // when the next free one opens up; null when there's one now
  usedOn: string | null // the repo this week's went to
}

/** Ones that failed don't count: the student got nothing. */
export async function getAllowance(userId: string): Promise<Allowance> {
  const used = (await recentPractices(userId)).filter((r) => statusOf(r) !== 'failed').sort((a, b) => b.created_at.localeCompare(a.created_at))
  const limit = weeklyPractices()
  if (used.length < limit) return { nextAt: null, usedOn: null }
  const oldest = used[limit - 1]
  return { nextAt: new Date(Date.parse(oldest?.created_at ?? now()) + WEEK_MS).toISOString(), usedOn: used[0]?.repo_name ?? null }
}

export type PracticeLimit = 'WEEKLY_USED' | 'TRY_TOMORROW' | 'SITE_FULL'

/** Uses up one practice, or says which limit is in the way. Writes first and counts after, so clicks at the same moment see each other. */
export async function claimPractice(userId: string, owner: string, repo: string): Promise<{ id: string } | { refused: PracticeLimit }> {
  const id = randomUUID()
  const at = now()
  const { error } = await table().insert({ id, user_id: userId, repo: repoKey(owner, repo), repo_name: `${owner}/${repo}`, status: 'writing', answer_1: null, answer_2: null, answer_3: null, transcriptions: 0, created_at: at, updated_at: at })
  if (error) throw new Error(`practices write failed: ${error.message}`)
  const cancel = async () => {
    const { error } = await table().delete().eq('id', id)
    if (error) throw new Error(`practices delete failed: ${error.message}`)
  }

  const dayAgo = new Date(Date.now() - DAY_MS).toISOString()
  try {
    const [mine, today] = await Promise.all([recentPractices(userId), table().select('id, created_at').gte('created_at', dayAgo)])
    if (today.error) throw new Error(`practices read failed: ${today.error.message}`)
    const refused: PracticeLimit | null =
      !within(mine.filter((r) => statusOf(r) !== 'failed'), id, weeklyPractices()) ? 'WEEKLY_USED'
      : !within(mine.filter((r) => Date.parse(r.created_at) >= Date.parse(dayAgo)), id, DAILY_TRIES) ? 'TRY_TOMORROW'
      : !within((today.data ?? []) as Recent[], id, siteDailyPractices()) ? 'SITE_FULL'
      : null
    if (!refused) return { id }
    await cancel()
    return { refused }
  } catch (err) {
    await cancel()
    throw err
  }
}

async function update(id: string, row: Partial<PracticeRow>): Promise<void> {
  const { error } = await table().update(row).eq('id', id)
  if (error) throw new Error(`practices update failed: ${error.message}`)
}

export const savePracticeQuestions = (id: string, made: { questions: Question[]; evidence: Sources; keywords: string[] }) => update(id, { ...made, status: 'ready', updated_at: now() })
export const failPractice = (id: string) => update(id, { status: 'failed', updated_at: now() })
export const saveGrade = (id: string, grade: PracticeGrade) => update(id, { grade, evidence: null, status: 'graded', updated_at: now() })
export const reopenPractice = (id: string) => update(id, { status: 'ready', updated_at: now() })

/** False when the answers are already being graded. */
export async function saveAnswer(id: string, number: AnswerNumber, answer: string): Promise<boolean> {
  const { data, error } = await table().update({ [`answer_${number}`]: answer }).eq('id', id).eq('status', 'ready').select('id')
  if (error) throw new Error(`practices update failed: ${error.message}`)
  return !!data?.length
}

/** Counts a recording before paying for it. False once the practice has had its share. */
export async function claimTranscription(row: PracticeRow): Promise<boolean> {
  if (row.transcriptions >= MAX_TRANSCRIPTIONS) return false
  const { data, error } = await table().update({ transcriptions: row.transcriptions + 1 }).eq('id', row.id).eq('transcriptions', row.transcriptions).select('id')
  if (error) throw new Error(`practices update failed: ${error.message}`)
  return !!data?.length
}

/** For a recording far longer than the page allows: length can't be read from the file, only from the words, so no more after this one. */
export const stopTranscriptions = (id: string) => update(id, { transcriptions: MAX_TRANSCRIPTIONS })

/** Lets one request do the grading, however many times the button is pressed. */
export async function claimGrading(row: PracticeRow): Promise<boolean> {
  const { data, error } = await table().update({ status: 'grading', updated_at: now() }).eq('id', row.id).eq('status', row.status).eq('updated_at', row.updated_at).select('id')
  if (error) throw new Error(`practices update failed: ${error.message}`)
  return !!data?.length
}

/** What the student's browser gets. The points stay hidden until they've been graded. */
export function toView(row: PracticeRow) {
  const status = statusOf(row)
  return {
    id: row.id,
    status,
    questions: (row.questions ?? []).map((q) => q.question),
    answers: answersOf(row),
    grade: status === 'graded' ? row.grade : null,
  }
}
export type PracticeView = ReturnType<typeof toView>
