import OpenAI from 'openai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from './helpers/fake-supabase'
import {
  applyFix,
  assembleCourse,
  findPassages,
  matchPath,
  checkModule,
  checkPlan,
  dropWrong,
  numberedSource,
  readAnswer,
  whenAllowed,
  resolveModule,
  salvageModule,
  tidyPlan,
  type Brief,
  type CoursePlan,
  type ModuleDraft,
  type ModuleSource,
  type Notes,
} from '@/lib/course'

vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))

// A made-up student project, nothing to do with RepoMax: the generator must
// not depend on any particular repo.
const APP = `from flask import Flask, request

@app.route('/recipes', methods=['POST'])
def add_recipe():
    data = request.get_json()
    if not data.get('title'):
        return {'error': 'Title is required'}, 400
    recipe = Recipe(title=data['title'])
    db.session.add(recipe)
    db.session.commit()
    return recipe.to_dict(), 201


def helper():
    return 1
`
const sources = { 'server/app.py': APP, 'server/models.py': APP, 'client/src/App.jsx': APP }
const allPaths = [...Object.keys(sources), 'README.md', 'tests/test_app.py']

const brief = (id: string, layouts: Brief['screens'][number]['layout'][], passage: string | null = 'server/app.py:3', analogy = `analogy ${id}`): Brief => ({
  id, label: id, title: `Title ${id}`, summary: 's', hook: 'h', analogy, keyInsight: 'k', whyCare: 'w', interviewQuestion: 'q', linkToNext: 'then',
  files: ['server/app.py'],
  screens: layouts.map((layout) => ({ teaches: 't', layout, parts: ['Page', 'Server', 'Database'], passage: layout === 'code' ? passage : null })),
  quiz: [{ kind: 'change', situation: 's' }, { kind: 'debug', situation: 's' }, { kind: 'trace', situation: 's' }],
})
const plan = (): CoursePlan => ({
  title: 'Recipe box', overview: 'o', mainUserAction: 'save a recipe',
  modules: [brief('one', ['flow', 'code', 'folders']), brief('two', ['chat', 'code', 'steps'], 'server/models.py:3'), brief('three', ['steps', 'code', 'match'], 'client/src/App.jsx:3')],
  extraEdges: [{ from: 'one', to: 'three', label: 'gets saved' }],
})
const notes: Notes = { whatItDoes: 'w', whoItsFor: 'w', parts: [], journey: [], services: [], patterns: [], choices: [], weakSpots: [] }
const takeaway = { title: 'Keep it', text: 'A lesson.' }
const draft = (): ModuleDraft => ({
  cards: [
    { title: 'Saving', intro: 'You press save.', takeaway: null, block: { type: 'flow', actors: ['Page', 'Server', 'Database'], steps: [
      { actor: 'Page', text: 'Send it' }, { actor: 'Server', text: 'Check it' }, { actor: 'Database', text: 'Store it' }, { actor: 'Page', text: 'Show it' }] } },
    { title: 'The route', intro: 'One route saves it.', takeaway, block: { type: 'code', passage: 'server/app.py:3', rows: [
      { fromLine: 4, english: 'Read the request.' }, { fromLine: 6, english: 'Check it.' }, { fromLine: 8, english: 'Save it.' }] } },
    { title: 'Parts', intro: 'Each has one job.', takeaway: null, block: { type: 'folders', items: [
      { path: 'server/', text: 'API' }, { path: 'client/', text: 'Pages' }, { path: 'tests/', text: 'Tests' }] } },
  ],
  glossary: [{ term: 'route', definition: 'An address the server answers.' }, { term: 'request', definition: 'A message to the server.' }, { term: 'unused', definition: 'x' }],
  quiz: [0, 1, 2].map((c) => ({ question: `Situation ${c}?`, options: ['a', 'b', 'c'], correctIndex: c, explanation: 'because' })),
})
const from: ModuleSource = { sources, allPaths, passages: findPassages(sources, ['server/app.py']), grounding: APP }
const one = brief('one', ['flow', 'code', 'folders'])
const check = (m: ModuleDraft, grounding = APP) => checkModule(m, one, { ...from, grounding })

describe('course checks', () => {
  it('accepts a sound plan and module', () => {
    expect(checkPlan(plan(), sources, notes)).toEqual([])
    expect(check(draft())).toEqual({ errors: [], badCards: [], badQuestions: [], fixable: false })
  })

  it('rejects plans with made-up files, repeated analogies or broken edges', () => {
    const p = plan()
    p.modules[0].files = ['server/nope.py']
    p.modules[2].screens[0].layout = 'tradeoff'
    p.modules[1].files = ['server/app.py', 'README.md']
    p.modules[2].analogy = p.modules[1].analogy
    p.extraEdges[0].to = 'ghost'
    const tidy = tidyPlan(p, sources)
    expect(tidy.modules[1].files).toEqual(['server/models.py', 'server/app.py'])
    const errors = checkPlan(tidy, sources, notes).join('\n')
    expect(tidy.modules[0].files).toEqual(['server/app.py']) // made-up file gone
    expect(errors).toContain('list no choices')
    expect(errors).toContain('different analogy')
    expect(errors).toContain('ghost')
  })

  it('repairs small planning mistakes instead of rejecting the plan', () => {
    const p = plan()
    p.modules[0].screens[1].passage = 'server/app.py:6' // inside the passage that starts at 3
    p.modules[2].screens[0].layout = 'chat' // a second chat
    p.modules[2].screens[0].parts = ['Page']
    const tidy = tidyPlan(p, sources)
    expect(tidy.modules[0].screens[1].passage).toBe('server/app.py:3')
    expect(tidy.modules[2].screens[0].layout).toBe('steps')
    expect(checkPlan(tidy, sources, notes)).toEqual([])
  })

  it('understands slightly wrong file names, but not made-up ones', () => {
    const paths = ['IssueBook.java', 'src/a/index.js', 'src/b/index.js']
    expect(matchPath('[IssueBook.java:45]', paths)).toBe('IssueBook.java')
    expect(matchPath('my-repo/IssueBook.java', paths)).toBe('IssueBook.java')
    expect(matchPath('b/index.js', paths)).toBe('src/b/index.js')
    expect(matchPath('index.js', paths)).toBeUndefined() // two candidates
    expect(matchPath('Ghost.java', paths)).toBeUndefined()
  })

  it('leaves out what the review calls wrong', () => {
    const m = resolveModule(draft(), one, from)
    expect(dropWrong(m, { badCards: [2], badQuestions: [0] })).toMatchObject({ cards: { length: 2 }, quiz: { length: 2 } })
    expect(dropWrong(m, { badCards: [1], badQuestions: [] })).toBeNull() // the only code card
  })

  it.each<[string, (m: ModuleDraft) => void, RegExp]>([
    ['made-up passage', (m) => { (m.cards[1].block as { passage: string }).passage = 'P99' }, /not one of the PASSAGES/],
    ['unlinked glossary', (m) => { m.glossary = [{ term: 'kubernetes', definition: 'x' }] }, /Glossary terms/],
    ['made-up folder', (m) => { (m.cards[2].block as { items: { path: string }[] }).items[0].path = 'backend/' }, /"backend\/" does not exist/],
    ['invented metric', (m) => { m.cards[0].intro = 'Handles 5000 users.' }, /does not appear in the source/],
    ['definition quiz', (m) => { m.quiz[0].question = 'What does API stand for?' }, /not a definition/],
    ['same layout twice', (m) => { m.cards.splice(1, 0, structuredClone(m.cards[0])) }, /follow the planned screens/],
    ['wall of text', (m) => { m.cards[0].intro = 'word '.repeat(60) }, /the limit is 170/],
  ])('rejects %s', (_name, mutate, expected) => {
    const m = draft()
    mutate(m)
    expect(check(m).errors.join('\n')).toMatch(expected)
  })

  it('rejects a lesson that talks about the files the writer was given', () => {
    const m = draft()
    m.quiz[0].explanation = 'The supplied files do not show how it recovers.'
    expect(check(m).errors.join()).toContain('"supplied files do not show')
  })

  it('knows when replacing one card or question is enough', () => {
    const m = draft()
    m.cards[0].title = 'x'.repeat(80)
    m.quiz[1].explanation = ''
    expect(check(m)).toMatchObject({ badCards: [0], badQuestions: [1], fixable: true })
    m.cards.pop() // a missing card needs a full rewrite
    expect(check(m).fixable).toBe(false)
  })

  it('changes only the parts the review found wrong', () => {
    const m = draft()
    const card = { ...m.cards[0], intro: 'Fixed.' }
    const question = { ...m.quiz[0], question: 'Fixed?' }
    const fixed = applyFix(m, { cards: [{ number: 1, card }, { number: 2, card }], questions: [{ number: 3, question }, { number: 9, question }] }, { badCards: [0], badQuestions: [2] })
    expect(fixed.cards).toEqual([card, m.cards[1], m.cards[2]])
    expect(fixed.quiz).toEqual([m.quiz[0], m.quiz[1], question])
    expect(applyFix(m, { cards: [], questions: [] }, { badCards: [0], badQuestions: [] })).toEqual(m)
  })

  it('allows a number the source contains', () => {
    const m = draft()
    m.cards[0].intro = 'Stops after 30 seconds.'
    expect(check(m, 'TIMEOUT = 30').errors).toEqual([])
  })

  it('leaves out a card that still fails, but never saves an incomplete module', () => {
    const badFolder = draft()
    ;(badFolder.cards[2].block as { items: { path: string }[] }).items[0].path = 'ghost/'
    expect(salvageModule(badFolder, one, from)?.cards).toHaveLength(2)
    const badCode = draft()
    ;(badCode.cards[1].block as { passage: string }).passage = 'P99'
    expect(salvageModule(badCode, one, from)).toBeNull()
  })
})

describe('course output', () => {
  it('finds whole blocks that fit a card', () => {
    const [p] = from.passages
    expect(p.text).toBe(APP.split('\n').slice(p.startLine - 1, p.endLine).join('\n'))
    expect(p.text).toContain('def add_recipe')
    expect(p.text).not.toContain('def helper')
    expect(p.endLine - p.startLine + 1).toBeGreaterThanOrEqual(7)
  })

  it('fills in every real line, whatever rows the model gave', () => {
    const [p] = from.passages
    const m = draft()
    ;(m.cards[1].block as { rows: { fromLine: number }[] }).rows[2].fromLine = 999
    const block = resolveModule(m, one, from).cards[1].block
    if (block.type !== 'code') throw new Error('expected code')
    expect(block.rows.map((r) => ('code' in r ? r.code : '')).join('\n')).toBe(p.text)
  })

  it('links each glossary term once and spreads out the right answers', () => {
    const m = draft()
    m.quiz.forEach((q) => (q.correctIndex = 0))
    const done = resolveModule(m, one, from)
    expect(done.cards[1].intro).toBe('One [[route|An address the server answers.]] saves it.')
    expect(new Set(done.quiz.map((q) => q.correctIndex)).size).toBe(3)
    expect(done.quiz.every((q) => q.options[q.correctIndex] === 'a')).toBe(true)
  })

  it('numbers lines truthfully and respects the budget', () => {
    const text = numberedSource(sources, ['server/app.py'], 60)
    expect(text).toContain('1| from flask import Flask')
    expect(text).not.toContain('commit')
  })

  it('links modules in order plus the extra edges', () => {
    const p = plan()
    const course = assembleCourse(p, p.modules.map((b) => resolveModule(draft(), b, from)))
    expect(course.edges.map((e) => `${e.from}>${e.to}`)).toEqual(['one>two', 'two>three', 'one>three'])
  })
})

describe('course store', () => {
  beforeEach(() => db.reset())

  it('keeps one row per commit and reads the right one', async () => {
    const { getCourse, saveCourse } = await import('@/lib/course-store')
    await saveCourse('Sam', 'Recipes', 'aaa', { status: 'generating' })
    await saveCourse('sam', 'recipes', 'aaa', { status: 'failed', error: 'LLM_ERROR' })
    expect(db.tables.repo_courses).toHaveLength(1)
    expect(await getCourse('SAM', 'recipes', { sha: 'aaa' })).toMatchObject({ status: 'failed', error: 'LLM_ERROR' })
    expect(await getCourse('sam', 'recipes', { sha: 'bbb' })).toBeNull()
  })

  it('stops waiting on a run that died', async () => {
    const { isStale } = await import('@/lib/course-store')
    const row = { repo: 'a/b', commit_sha: 'x', status: 'generating' as const, course: null, error: null, build: null }
    expect(isStale({ ...row, updated_at: new Date().toISOString() })).toBe(false)
    expect(isStale({ ...row, updated_at: new Date(Date.now() - 3_600_000).toISOString() })).toBe(true)
  })
})

describe('reading the model\'s answer', () => {
  const stream = async function* (parts: string[], seen: { count: number }) {
    for (const content of parts) { seen.count++; yield { type: 'response.output_text.delta', delta: content } }
    yield { type: 'response.completed' }
  }

  it('joins the pieces, including normal spacing', async () => {
    expect(await readAnswer(stream(['{"a":', '\n    ', '1}'], { count: 0 }))).toBe('{"a":\n    1}')
  })

  it('gives up early on an answer that turns into endless blank space', async () => {
    const seen = { count: 0 }
    expect(await readAnswer(stream(['{"a":', ...Array(5000).fill('\t\t  ')], seen))).toBeNull()
    expect(seen.count).toBeLessThan(100)
  })
})

describe('waiting for the OpenAI speed limit', () => {
  const refused = (code: string) => new OpenAI.RateLimitError(429, { code, message: code }, code, new Headers())

  it('tries again when too many tokens were used this minute', async () => {
    // The second one is how a refusal looks when it arrives inside the stream: no status.
    const inStream = new OpenAI.APIError(undefined, { code: 'rate_limit_exceeded' }, 'Rate limit reached', undefined)
    const call = vi.fn().mockRejectedValueOnce(refused('rate_limit_exceeded')).mockRejectedValueOnce(inStream).mockResolvedValue('answer')
    expect(await whenAllowed(call, new AbortController().signal, 1)).toBe('answer')
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('fails straight away when the account is out of credits', async () => {
    const call = vi.fn().mockRejectedValue(refused('insufficient_quota'))
    await expect(whenAllowed(call, new AbortController().signal, 1)).rejects.toThrow('insufficient_quota')
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('stops waiting when the time for the call is up', async () => {
    const call = vi.fn().mockRejectedValue(refused('rate_limit_exceeded'))
    await expect(whenAllowed(call, AbortSignal.timeout(30), 5)).rejects.toThrow('429')
  })
})
