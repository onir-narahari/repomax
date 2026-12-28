import type { Course } from './course'

// Turns a saved course into the compact shape public/lesson.html draws.
// Used by the course API and by scripts/learn-repo/render.mjs, which runs this
// file directly in Node, so only type imports are allowed here.

type Card = Course['modules'][number]['cards'][number]
type Block = Card['block']
type BlockOf<T extends Block['type']> = Extract<Block, { type: T }>

const spaces = (line: string) => line.replace(/\t/g, '  ')

function flow(b: BlockOf<'flow'>) {
  // The page draws the busiest part in the middle and the starting part on the left.
  const count = (name: string) => b.steps.filter((s) => s.actor === name).length
  const [first, ...rest] = b.actors
  const hub = rest.reduce((best, name) => (count(name) > count(best) ? name : best))
  const order = [first, hub, ...rest.filter((name) => name !== hub)]
  return { t: 'flow', a: order.map((name) => ['', name]), s: b.steps.map((s) => [order.indexOf(s.actor), s.text]) }
}

function code(b: BlockOf<'code'>) {
  const rows = b.rows.map((r) => ({ lines: r.code.split('\n').map(spaces), english: r.english }))
  const filled = rows.flatMap((r) => r.lines).filter((l) => l.trim())
  const indent = Math.min(...filled.map((l) => l.length - l.trimStart().length))
  return { t: 'code', f: b.path, a: b.startLine, b: b.endLine, r: rows.map((r) => [r.lines.map((l) => l.slice(indent)).join('\n'), r.english]) }
}

/** Just the file name, or a little more of the path when two would look the same. */
function shortPath(path: string, all: string[]): string {
  const parts = path.split('/')
  for (let n = 1; n < parts.length; n++) {
    const end = parts.slice(-n).join('/')
    if (all.filter((p) => p === end || p.endsWith(`/${end}`)).length === 1 && !/^(route|page|index|__init__|views|models)\.\w+$/.test(end)) return end
  }
  return path
}

function toBlock(b: Block) {
  switch (b.type) {
    case 'flow':
      return flow(b)
    case 'code':
      return code(b)
    case 'chat':
      return { t: 'chat', m: b.messages.map((m) => [m.from, m.text]) }
    case 'steps':
      return { t: 'steps', c: b.items.map((x) => [x.title, x.text]) }
    case 'folders':
      return { t: 'dir', c: b.items.map((x) => [x.path, x.text]) }
    case 'services':
      return { t: 'cards', c: b.items.map((x) => ['', x.title, x.text]) }
    case 'split':
      return { t: 'split', a: [b.start.title, b.start.text], m: b.branches.map((x) => [x.title, x.text]), z: [b.end.title, b.end.text] }
    case 'compare':
      return { t: 'vs', c: b.options.map((o) => ({ k: o.tone === 'yes' ? 'ok' : 'no', h: o.title, s: o.summary, l: o.examples.map((x) => [x.title, x.text]) })) }
    case 'match': {
      const files = b.items.map((x) => x.file)
      return {
        t: 'match',
        c: files.map((file, i) => [String(i), shortPath(file, files)]),
        z: b.items.map((_, i) => (i + 1) % b.items.length).map((i) => [String(i), b.items[i].job]), // shifted, so the answers don't line up
      }
    }
    case 'tradeoff':
      return { t: 'trade', o: [b.question, b.answer, b.cost], inferred: b.reasonSource === 'inferred' }
    case 'bug':
      return { t: 'bug', h: b.question, f: b.path, n: b.hint, w: b.explanation, l: b.lines.map((l, i) => [spaces(l), i === b.bugIndex] as const).filter(([l]) => l.trim()) }
  }
}

function toPage(card: Card) {
  const block = toBlock(card.block)
  if (card.block.type === 'tradeoff') return { h: 'Interview hack: know your tradeoffs', b: [block] }
  const takeaway = card.takeaway ? [{ t: 'call', h: card.takeaway.title, s: card.takeaway.text }] : []
  return { h: card.title, b: [{ t: 'p', s: card.intro }, block, ...takeaway] }
}

export function toLesson(course: Course) {
  // Ids end up in HTML attributes and the model wrote them, so keep only safe characters.
  const ids = new Map(course.modules.map((m, i) => [m.id, `${i + 1}-${m.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`]))
  const id = (raw: string) => ids.get(raw) ?? ''
  return {
    title: course.title,
    lessons: course.modules.map((m) => ({
      id: id(m.id),
      label: m.label,
      title: m.title,
      sub: m.summary,
      pages: [
        ...m.cards.map(toPage),
        ...m.quiz.map((q) => ({ h: '', b: [{ t: 'q', q: q.question, o: q.options, c: q.correctIndex, w: q.explanation }] })),
      ],
    })),
    edges: course.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => [id(e.from), id(e.to), e.label]),
  }
}
export type Lesson = ReturnType<typeof toLesson>
