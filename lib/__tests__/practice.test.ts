import { describe, expect, it, vi } from 'vitest'
import { checkQuestions, evidenceFor, finishGrade, scoreAnswer, withoutMadeUpNumbers, type Question, type RawGrade } from '@/lib/practice'

vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))

const sources = { 'server/app.py': "def add():\n    if not title:\n        return error\n    db.save(recipe)\n", 'server/big.py': `${'x = 1\n'.repeat(20_000)}needle_here = 2\n${'y = 1\n'.repeat(20_000)}` }
const point = (quote = 'db.save(recipe)', path = 'server/app.py') => ({ point: 'It saves the recipe.', path, quote })
const question = (kind: Question['kind'], points = [point(), point(), point()]): Question => ({ kind, question: 'What happens?', points })
const three = [question('walkthrough'), question('decision'), question('pressure')]

describe('checkQuestions', () => {
  it('accepts grounded questions, fixes near-miss paths and puts them in order', () => {
    const near = question('decision', [point('db.save(recipe)', './server/app.py'), point(), point('if not title: return error')])
    const { questions, errors } = checkQuestions([question('pressure'), near, question('walkthrough')], sources)
    expect(errors).toEqual([])
    expect(questions.map((q) => q.kind)).toEqual(['walkthrough', 'decision', 'pressure'])
    expect(questions[1].points[0].path).toBe('server/app.py')
  })

  it('rejects made-up files, made-up code and a missing kind', () => {
    const bad = question('decision', [point('redis.get(key)'), point('db.save(recipe)', 'nope.py'), point()])
    expect(checkQuestions([question('walkthrough'), bad, question('walkthrough')], sources).errors).toHaveLength(3)
  })
})

describe('leaving out points', () => {
  it('drops one bad point when enough good ones are left', () => {
    const extra = question('decision', [point(), point(), point(), point('redis.get(key)')])
    const { questions, errors } = checkQuestions([question('walkthrough'), extra, question('pressure')], sources)
    expect(errors).toEqual([])
    expect(questions[1].points).toHaveLength(3)
  })
})

describe('last try', () => {
  it('takes a long question or two good points rather than failing the start', () => {
    const long = { ...question('decision', [point(), point(), point('redis.get(key)')]), question: 'Why? '.repeat(60) }
    const set = [question('walkthrough'), long, question('pressure')]
    expect(checkQuestions(set, sources).errors).toHaveLength(2)
    expect(checkQuestions(set, sources, true).errors).toEqual([])
  })
})

describe('evidenceFor', () => {
  it('never leaves text Postgres refuses to store', () => {
    const out = evidenceFor([question('walkthrough', [point('needle', 'e.py'), point('needle', 'e.py'), point('needle', 'e.py')])], { 'e.py': `${'😀'.repeat(40_000)}a needle\0${'😀'.repeat(40_000)}` })
    expect(out['e.py']).toContain('needle')
    expect(out['e.py']).not.toMatch(/\0|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })

  it('keeps the quoted part of a file too long to send', () => {
    const out = evidenceFor([question('walkthrough', [point(), point('needle_here = 2', 'server/big.py')])], sources)
    expect(out['server/app.py']).toBe(sources['server/app.py'])
    expect(out['server/big.py']).toContain('needle_here')
    expect(out['server/big.py'].length).toBeLessThanOrEqual(30_000)
  })
})

describe('grading', () => {
  it('leaves made-up impact out of the stronger answer', () => {
    const text = 'It saves with db.save in app.py. That made it 40% faster for 500 users! It caps at 50 requests.'
    expect(withoutMadeUpNumbers(text, 'limit = "50 requests"')).toBe('It saves with db.save in app.py. It caps at 50 requests.')
  })

  it('scores by points made, and takes one off per false claim', () => {
    const made = (...m: Array<'yes' | 'partly' | 'no'>) => m.map((x) => ({ made: x }))
    expect(scoreAnswer(made('yes', 'yes', 'yes'), 0)).toBe(4)
    expect(scoreAnswer(made('yes', 'yes', 'no'), 0)).toBe(3)
    expect(scoreAnswer(made('yes', 'no', 'no'), 0)).toBe(2)
    expect(scoreAnswer(made('no', 'no', 'no'), 2)).toBe(1)
    expect(scoreAnswer(made('yes', 'yes', 'yes'), 1)).toBe(3)
  })

  const answer = (number: number, said: string, path = 'server/app.py') => ({
    number, points: [1, 2, 3].map((n) => ({ number: n, made: 'yes' as const })), falseClaims: [{ said, actually: 'It saves to a database.', path, wrongPoint: null as number | null }], good: 'g', improve: 'i', strongerAnswer: 's',
  })

  it('never ticks a point the student got wrong, and counts the mistake once', () => {
    const wrong = answer(1, 'saves it to Redis')
    wrong.falseClaims[0].wrongPoint = 2
    const raw: RawGrade = { summary: 's', answers: [wrong, answer(2, 'x'), answer(3, 'x')] }
    const [first] = finishGrade(raw, three, ['Well, it saves it to Redis and returns.', '', ''], sources).answers
    expect(first.points.map((p) => p.made)).toEqual(['yes', 'no', 'yes'])
    expect(first.score).toBe(3)
    expect(first.falseClaims).toEqual([{ said: 'saves it to Redis', actually: 'It saves to a database.', path: 'server/app.py' }])
  })

  it('drops criticism of things the student never said, and gives silence a 1', () => {
    const raw: RawGrade = { summary: 's', answers: [answer(3, 'x'), answer(1, 'saves it to Redis'), answer(2, 'uses MongoDB')] }
    const { answers } = finishGrade(raw, three, ['So, um, it saves it to redis, and returns.', 'It saves the recipe in the database.', ''], sources)
    expect(answers.map((a) => a.falseClaims.length)).toEqual([1, 0, 0])
    expect(answers.map((a) => a.score)).toEqual([3, 4, 1])
  })
})
