import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from './helpers/fake-supabase'
import { sampleCourse } from './helpers/sample-course'

const mocks = vi.hoisted(() => ({
  user: { id: 'sam' } as { id: string } | null,
  head: 'sha1',
  send: vi.fn(),
  fetchMetadata: vi.fn(),
}))
vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))
vi.mock('@/lib/supabase-server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }) }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: mocks.send } }))
vi.mock('@/lib/github', async (original) => ({
  ...(await original<typeof import('@/lib/github')>()),
  fetchHeadSha: async () => mocks.head,
  fetchMetadata: mocks.fetchMetadata,
}))

import { GET, POST } from '@/app/api/course/route'
import { PUT } from '@/app/api/course/progress/route'
import { GET as LIST } from '@/app/api/courses/route'
import { reportBuild, saveCourse } from '@/lib/course-store'

const request = (path: string, method = 'GET', body?: unknown) => new NextRequest(`http://test${path}`, { method, body: body ? JSON.stringify(body) : undefined })
const ask = async (repo: string, update?: boolean) => {
  const res = await POST(request('/api/course', 'POST', { repoUrl: `https://github.com/${repo}`, update }))
  await new Promise((r) => setTimeout(r, 2)) // the limits go by time, and real requests aren't in the same millisecond
  return { code: res.status, ...(await res.json()) }
}
const read = async (repo: string) => (await GET(request(`/api/course?repo=${repo}`))).json()
const list = async () => (await (await LIST()).json()).courses
const progress = { done: { '1-saving': 1 }, pos: { '1-saving': 2 }, max: { '1-saving': 4 }, ans: { '1-saving3': 0 } }
const save = (courseId: string) => PUT(request('/api/course/progress', 'PUT', { repo: 'Sam/Recipes', courseId, progress, lessonsDone: 1, lessonsTotal: 3 }))

beforeEach(() => {
  db.reset()
  mocks.user = { id: 'sam' }
  mocks.head = 'sha1'
  mocks.send.mockReset().mockResolvedValue(undefined)
  mocks.fetchMetadata.mockReset().mockResolvedValue({})
})

describe('course API', () => {
  it('needs a signed-in user everywhere', async () => {
    mocks.user = null
    expect((await ask('sam/recipes')).code).toBe(401)
    expect((await GET(request('/api/course?repo=sam/recipes'))).status).toBe(401)
    expect((await save('1:sha1')).status).toBe(401)
    expect((await LIST()).status).toBe(401)
  })

  it('builds a course once, then reuses it for everyone', async () => {
    expect(await read('Sam/Recipes')).toEqual({ status: 'none' })
    expect(await ask('Sam/Recipes')).toEqual({ code: 202, status: 'building' })
    expect(await ask('Sam/Recipes')).toEqual({ code: 202, status: 'building' })
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(await list()).toEqual([{ repo: 'Sam/Recipes', status: 'building', lessonsDone: 0, lessonsTotal: null, buildPercent: 0 }])

    await saveCourse('Sam', 'Recipes', 'sha1', { status: 'ready', course: sampleCourse() })
    mocks.user = { id: 'kim' }
    expect(await ask('sam/recipes')).toEqual({ code: 200, status: 'ready' })
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(db.tables.course_requests).toHaveLength(1)
  })

  it('shows how far a build is, and a late report never reopens a finished one', async () => {
    await ask('Sam/Recipes')
    expect(await read('sam/recipes')).toEqual({ status: 'building', build: null })
    const build = { percent: 42, label: 'Planning 4 lessons' }
    await reportBuild('Sam', 'Recipes', 'sha1', build)
    expect(await read('sam/recipes')).toEqual({ status: 'building', build })
    expect((await list())[0].buildPercent).toBe(42)

    await saveCourse('Sam', 'Recipes', 'sha1', { status: 'failed', error: 'COURSE_FAILED' })
    await reportBuild('Sam', 'Recipes', 'sha1', build)
    expect(await read('sam/recipes')).toEqual({ status: 'failed', error: 'COURSE_FAILED' })
    expect(db.tables.repo_courses[0].build).toBeNull()
  })

  it('lets a student try again, still free, when a build was never picked up', async () => {
    await ask('sam/recipes')
    db.tables.repo_courses[0].updated_at = new Date(Date.now() - 4 * 60_000).toISOString()
    expect(await read('sam/recipes')).toEqual({ status: 'failed', error: 'TIMED_OUT' })
    expect(await ask('sam/recipes')).toEqual({ code: 202, status: 'building' })
    expect(mocks.send).toHaveBeenCalledTimes(2)
  })

  it('keeps waiting for a slow build that has reported in', async () => {
    await ask('sam/recipes')
    await reportBuild('sam', 'recipes', 'sha1', { percent: 7, label: 'Reading 9 files' })
    db.tables.repo_courses[0].updated_at = new Date(Date.now() - 4 * 60_000).toISOString()
    expect(await ask('sam/recipes')).toEqual({ code: 202, status: 'building' })
    expect(mocks.send).toHaveBeenCalledTimes(1)
  })

  const daysPass = () => { for (const r of db.tables.course_requests) r.created_at = new Date(Date.now() - 25 * 3_600_000).toISOString() }

  it('gives each student one new course, ever', async () => {
    await ask('sam/a')
    expect(await ask('sam/b')).toEqual({ code: 429, error: 'FREE_USED' })
    expect(await read('sam/b')).toEqual({ status: 'none' })
    daysPass()
    expect(await ask('sam/b')).toEqual({ code: 429, error: 'FREE_USED' })
    expect(mocks.send).toHaveBeenCalledTimes(1)

    mocks.user = { id: 'kim' }
    expect((await ask('sam/b')).code).toBe(202)
    await saveCourse('sam', 'b', 'sha1', { status: 'ready', course: sampleCourse() })
    mocks.user = { id: 'sam' }
    expect((await ask('sam/b')).code).toBe(200) // already built, so it's free to open
  })

  it('lets exactly one through when two are asked for at the same moment', async () => {
    const codes = (await Promise.all([ask('sam/a'), ask('sam/b')])).map((r) => r.code)
    expect(codes.sort()).toEqual([202, 429])
  })

  it('caps new courses a day across the site, and frees up the next day', async () => {
    vi.stubEnv('COURSE_DAILY_CAP', '2')
    try {
      for (const id of ['u1', 'u2']) { mocks.user = { id }; expect((await ask(`${id}/a`)).code).toBe(202) }
      mocks.user = { id: 'u3' }
      expect(await ask('u3/a')).toEqual({ code: 429, error: 'SITE_FULL' })
      daysPass()
      expect((await ask('u3/a')).code).toBe(202)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('gives the course back when a build fails, but only a few times a day', async () => {
    const { refundFailedCourse } = await import('@/lib/course-store')
    for (const repo of ['a', 'b', 'c']) {
      expect((await ask(`sam/${repo}`)).code).toBe(202)
      await refundFailedCourse('sam', repo, 'sha1')
    }
    expect(await ask('sam/d')).toEqual({ code: 429, error: 'TRY_TOMORROW' })
    daysPass()
    expect((await ask('sam/d')).code).toBe(202)
  })

  it("doesn't count a course that never got queued", async () => {
    mocks.send.mockRejectedValue(new Error('down'))
    expect((await ask('sam/recipes')).code).toBe(500)
    expect(db.tables.course_requests).toHaveLength(0)
    expect(await read('sam/recipes')).toEqual({ status: 'failed', error: 'QUEUE_ERROR' })
  })

  it('refuses private repos without using up the limit', async () => {
    mocks.fetchMetadata.mockRejectedValue(new Error('PRIVATE_REPO'))
    expect(await ask('sam/secret')).toEqual({ code: 403, error: 'PRIVATE_REPO' })
    expect(db.tables.course_requests ?? []).toHaveLength(0)
  })

  it('keeps the old course open while an update is built or fails', async () => {
    await saveCourse('sam', 'recipes', 'sha1', { status: 'ready', course: sampleCourse() })
    db.tables.repo_courses[0].updated_at = '2026-01-01T00:00:00.000Z'
    expect(await read('sam/recipes')).toMatchObject({ status: 'ready', outdated: false, updating: false })
    expect(await ask('sam/recipes', true)).toEqual({ code: 200, status: 'ready' }) // nothing new to build

    mocks.head = 'sha2'
    expect(await read('sam/recipes')).toMatchObject({ outdated: true })
    expect((await ask('sam/recipes')).code).toBe(200) // new commits alone don't cost anything
    expect(mocks.send).not.toHaveBeenCalled()
    expect((await ask('sam/recipes', true)).code).toBe(202)
    expect(await read('sam/recipes')).toMatchObject({ status: 'ready', courseId: '1:sha1', updating: true })
    expect((await list())[0].status).toBe('ready')
    await saveCourse('sam', 'recipes', 'sha2', { status: 'failed', error: 'COURSE_FAILED' })
    expect(await read('sam/recipes')).toMatchObject({ status: 'ready', courseId: '1:sha1', updating: false })
  })

  it('saves progress per student and course version', async () => {
    await saveCourse('sam', 'recipes', 'sha1', { status: 'ready', course: sampleCourse() })
    expect((await save('1:sha1')).status).toBe(200)
    expect((await read('sam/recipes')).progress).toEqual(progress)
    await ask('Sam/Recipes') // opening it again keeps the progress
    expect(await list()).toEqual([{ repo: 'Sam/Recipes', status: 'ready', lessonsDone: 1, lessonsTotal: 3, buildPercent: null }])
    mocks.user = { id: 'kim' }
    expect((await read('sam/recipes')).progress).toBeNull()
    mocks.user = { id: 'sam' }
    await save('1:older')
    expect((await read('sam/recipes')).progress).toBeNull()
  })

  it('rejects malformed progress', async () => {
    const res = await PUT(request('/api/course/progress', 'PUT', { repo: 'sam/recipes', courseId: 'x', progress: { done: { a: 'b' } }, lessonsDone: 1, lessonsTotal: 3 }))
    expect(res.status).toBe(400)
  })
})
