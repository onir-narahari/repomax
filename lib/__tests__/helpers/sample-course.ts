import type { Course } from '@/lib/course'

// A finished course with every kind of card. NASTY is what a hostile repo could
// get into a file path or a model's reply.
export const NASTY = '<img src=x onerror=alert(1)>'

const card = (title: string, block: Course['modules'][number]['cards'][number]['block']) => ({
  title,
  intro: 'You press save and the [[server|The program that answers the page]] takes over.',
  block,
  takeaway: { title: 'Check it twice', text: 'The page helps, the server decides.' },
})
const item = (title: string) => ({ title, text: `${title} in one plain sentence.` })
const quiz = [0, 1].map((n) => ({
  question: `Question ${n + 1}: a recipe saves without a title. Where do you look first?`,
  options: ['The server check', 'The page colors', 'The README'],
  correctIndex: 0,
  explanation: 'The server decides what gets saved.',
}))

export const sampleCourse = (): Course => ({
  title: 'Recipe box',
  overview: 'Save and share recipes.',
  modules: [
    {
      id: 'saving', label: `Saving${NASTY}`, title: 'What happens when you save', summary: 's', quiz,
      cards: [
        card('One save, start to finish', { type: 'flow', actors: ['Page', 'Server', 'Database'], steps: [
          { actor: 'Page', text: 'Sends the recipe' }, { actor: 'Server', text: 'Checks the title' }, { actor: 'Database', text: 'Stores it' }, { actor: 'Page', text: 'Shows it' }] }),
        card('The check that matters', { type: 'code', path: `server/${NASTY}.py`, startLine: 3, endLine: 6, rows: [
          { code: '  data = request.get_json()', english: 'Read what the page sent.' }, { code: "  if not data.get('title'):\n    return {'error': 'Title is required'}, 400", english: 'No title, no save.' }] }),
        card('Where things live', { type: 'folders', items: [{ path: 'server', text: 'Rules' }, { path: 'client', text: 'Screens' }, { path: 'tests', text: 'Checks' }] }),
      ],
    },
    {
      id: 'parts', label: 'The parts', title: 'Who does what', summary: 's', quiz,
      cards: [
        card('A group chat', { type: 'chat', messages: ['Page', 'Server', 'Database', 'Server', 'Page'].map((from) => ({ from, text: `${from} says hi` })) }),
        card('In order', { type: 'steps', items: [item('Read'), item('Check'), item('Store')] }),
        card('Two sides', { type: 'compare', options: [{ title: 'Checked', summary: 'Safe', tone: 'yes', examples: [item('A'), item('B')] }, { title: 'Unchecked', summary: 'Risky', tone: 'no', examples: [item('C'), item('D')] }] }),
        card('At once', { type: 'split', start: item('Start'), branches: [item('Left'), item('Right')], end: item('End') }),
      ],
    },
    {
      id: 'limits', label: 'Weak spots', title: 'What could break', summary: 's', quiz,
      cards: [
        card('Outside help', { type: 'services', items: [item('Flask'), item('SQLite')] }),
        card('Match the file', { type: 'match', items: [{ file: 'server/app.py', job: 'Rules' }, { file: 'client/App.jsx', job: 'Screens' }, { file: 'server/models.py', job: 'Data' }] }),
        card('Spot it', { type: 'bug', question: 'Which line loses data?', path: 'server/app.py', startLine: 1, lines: ['a = 1', 'b = 2', 'c = 3'], bugIndex: 1, hint: 'Look again.', explanation: 'b is wrong.' }),
        card('Why', { type: 'tradeoff', question: 'Why SQLite?', answer: 'I wanted no setup.', cost: 'One writer at a time.', reasonSource: 'inferred', evidencePath: 'server/app.py' }),
      ],
    },
  ],
  edges: [{ from: 'saving', to: 'parts', label: `asks${NASTY}` }, { from: 'parts', to: 'limits', label: 'can fail' }],
})
