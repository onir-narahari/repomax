import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from './helpers/fake-supabase'

const mocks = vi.hoisted(() => ({
  user: { id: 'sam' } as { id: string } | null,
  fetchMetadata: vi.fn(),
  prepare: vi.fn(),
  transcribe: vi.fn(),
  grade: vi.fn(),
}))
vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))
vi.mock('@/lib/supabase-server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }) }))
vi.mock('@/lib/github', async (original) => ({ ...(await original<typeof import('@/lib/github')>()), fetchHeadSha: async () => 'sha1', fetchMetadata: mocks.fetchMetadata }))
vi.mock('@/lib/practice', async (original) => ({ ...(await original<typeof import('@/lib/practice')>()), preparePractice: mocks.prepare, transcribe: mocks.transcribe, gradeAnswers: mocks.grade }))

import { GET, POST } from '@/app/api/practice/route'
import { POST as ANSWER } from '@/app/api/practice/[id]/answer/route'
import { POST as GRADE } from '@/app/api/practice/[id]/grade/route'

const start = async (repo: string) => {
  const res = await POST(new NextRequest('http://test/api/practice', { method: 'POST', body: JSON.stringify({ repoUrl: `https://github.com/${repo}` }) }))
  await new Promise((r) => setTimeout(r, 2)) // the limits go by time, and real requests aren't in the same millisecond
  return { code: res.status, ...(await res.json()) }
}
const read = async (repo: string) => (await GET(new NextRequest(`http://test/api/practice?repo=${repo}`))).json()
const answer = async (id: string, number: number, what: string | Blob) => {
  const body = new FormData()
  body.set('number', String(number))
  body.set(typeof what === 'string' ? 'text' : 'audio', what)
  const res = await ANSWER(new NextRequest(`http://test/api/practice/${id}/answer`, { method: 'POST', body }), { params: Promise.resolve({ id }) })
  return { code: res.status, ...(await res.json()) }
}
const grade = async (id: string) => {
  const res = await GRADE(new NextRequest(`http://test/api/practice/${id}/grade`, { method: 'POST' }), { params: Promise.resolve({ id }) })
  return { code: res.status, ...(await res.json()) }
}
const row = () => db.tables.practices[0]
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString()
const audio = (type = 'audio/webm;codecs=opus') => new Blob(['sound'], { type })
const points = [{ point: 'SECRET', path: 'a.py', quote: 'x = 1' }]
const questions = ['One?', 'Two?', 'Three?'].map((question) => ({ kind: 'walkthrough', question, points }))
const graded = { summary: 'Close.', answers: [] }

beforeEach(() => {
  db.reset()
  mocks.user = { id: 'sam' }
  mocks.fetchMetadata.mockReset().mockResolvedValue({})
  mocks.prepare.mockReset().mockResolvedValue({ questions, evidence: { 'a.py': 'x = 1' }, keywords: ['flask'] })
  mocks.transcribe.mockReset().mockResolvedValue('It saves the recipe.')
  mocks.grade.mockReset().mockResolvedValue(graded)
})

describe('practice API', () => {
  it('needs a signed-in user everywhere', async () => {
    const { practice } = await start('sam/recipes')
    mocks.user = null
    expect([(await start('sam/recipes')).code, (await answer(practice.id, 1, 'x')).code, (await grade(practice.id)).code]).toEqual([401, 401, 401])
    expect(await read('sam/recipes')).toEqual({ error: 'NOT_SIGNED_IN' })
  })

  it('runs start to finish, and keeps the points hidden until the grade', async () => {
    const { code, practice } = await start('Sam/Recipes')
    expect(code).toBe(200)
    expect(practice).toMatchObject({ status: 'ready', questions: ['One?', 'Two?', 'Three?'], answers: [null, null, null], grade: null })
    expect(JSON.stringify(practice)).not.toContain('SECRET')

    expect(await answer(practice.id, 1, audio())).toEqual({ code: 200, answer: 'It saves the recipe.' })
    expect(mocks.transcribe).toHaveBeenCalledWith(expect.anything(), 'webm', ['flask'])
    expect(await answer(practice.id, 2, ' Typed. ')).toEqual({ code: 200, answer: 'Typed.' })
    expect((await grade(practice.id)).error).toBe('NOT_FINISHED')
    await answer(practice.id, 3, '')

    expect((await grade(practice.id)).practice).toMatchObject({ status: 'graded', grade: graded })
    expect(mocks.grade.mock.calls[0][1]).toEqual(['It saves the recipe.', 'Typed.', ''])
    expect((await answer(practice.id, 1, 'better')).code).toBe(409)
    await grade(practice.id)
    expect(mocks.grade).toHaveBeenCalledTimes(1)
  })

  it('gives one a week, and hands back an unfinished one', async () => {
    const first = await start('sam/recipes')
    expect((await start('Sam/recipes')).practice.id).toBe(first.practice.id)
    expect(await start('sam/other')).toEqual({ code: 429, error: 'WEEKLY_USED' })
    const other = await read('sam/other')
    expect(other).toMatchObject({ practice: null, usedOn: 'sam/recipes' })
    expect(Date.parse(other.nextAt) - Date.now()).toBeGreaterThan(6.9 * 864e5)
    expect(db.tables.practices).toHaveLength(1)

    row().created_at = daysAgo(7.1)
    expect((await read('sam/other')).nextAt).toBeNull()
    expect((await start('sam/other')).code).toBe(200)
    mocks.user = { id: 'kim' }
    expect((await start('sam/recipes')).code).toBe(200)
  })

  it('lets only one through when two repos are started at once', async () => {
    const results = await Promise.all([start('sam/a'), start('sam/b')])
    expect(results.map((r) => r.code).sort()).toEqual([200, 429])
  })

  it('does not use up the free one when it fails, but stops endless tries', async () => {
    mocks.prepare.mockRejectedValue(new Error('NO_SOURCE_CODE'))
    expect(await start('sam/recipes')).toEqual({ code: 422, error: 'NO_SOURCE_CODE' })
    expect(await read('sam/recipes')).toEqual({ practice: null, nextAt: null, usedOn: null })
    for (let i = 0; i < 4; i++) await start('sam/recipes')
    expect((await start('sam/recipes')).error).toBe('TRY_TOMORROW')
    mocks.fetchMetadata.mockRejectedValue(new Error('PRIVATE_REPO'))
    expect((await start('sam/secret')).error).toBe('PRIVATE_REPO')
  })

  it("keeps students out of each other's practices", async () => {
    const { practice } = await start('sam/recipes')
    mocks.user = { id: 'kim' }
    expect((await answer(practice.id, 1, 'hi')).code).toBe(404)
    expect((await grade(practice.id)).code).toBe(404)
    expect((await read('sam/recipes')).practice).toBeNull()
  })

  it('refuses bad, silent and too many recordings', async () => {
    const { practice } = await start('sam/recipes')
    expect((await answer(practice.id, 4, 'x')).code).toBe(400)
    expect((await answer(practice.id, 1, audio('image/png'))).code).toBe(400)
    expect((await answer(practice.id, 1, new Blob([new Uint8Array(3_000_001)], { type: 'audio/mp4' }))).code).toBe(413)
    mocks.transcribe.mockResolvedValueOnce('')
    expect((await answer(practice.id, 1, audio())).error).toBe('NO_SPEECH')
    for (let i = 0; i < 7; i++) expect((await answer(practice.id, 1, audio('audio/mp4'))).code).toBe(200)
    expect((await answer(practice.id, 1, audio())).error).toBe('TOO_MANY_RECORDINGS')
  })

  it('takes no more recordings after one far too long for two minutes', async () => {
    const { practice } = await start('sam/recipes')
    mocks.transcribe.mockResolvedValueOnce('word '.repeat(3_000))
    expect((await answer(practice.id, 1, audio())).answer).toHaveLength(6_000)
    expect((await answer(practice.id, 2, audio())).error).toBe('TOO_MANY_RECORDINGS')
    expect((await answer(practice.id, 2, 'typed')).code).toBe(200)
    expect((await answer('not-an-id', 1, 'x')).code).toBe(404)
  })

  it('keeps the answers when grading fails, and grades once for two clicks', async () => {
    const { practice } = await start('sam/recipes')
    for (const n of [1, 2, 3]) await answer(practice.id, n, 'an answer')
    mocks.grade.mockRejectedValueOnce(new Error('LLM_ERROR'))
    expect((await grade(practice.id)).code).toBe(500)
    expect((await read('sam/recipes')).practice).toMatchObject({ status: 'ready', answers: ['an answer', 'an answer', 'an answer'] })
    const both = await Promise.all([grade(practice.id), grade(practice.id)])
    expect(both.map((r) => r.code).sort()).toEqual([200, 409])
    expect(mocks.grade).toHaveBeenCalledTimes(2)
  })

  it('recovers from a request that died part way', async () => {
    const { practice } = await start('sam/recipes')
    for (const n of [1, 2, 3]) await answer(practice.id, n, 'an answer')
    Object.assign(row(), { status: 'grading', updated_at: daysAgo(1) })
    expect((await grade(practice.id)).code).toBe(200)
    Object.assign(row(), { status: 'writing', updated_at: daysAgo(1) })
    expect(await read('sam/recipes')).toEqual({ practice: null, nextAt: null, usedOn: null })
  })
})
