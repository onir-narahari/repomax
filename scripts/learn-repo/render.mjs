// Puts a generated course (the JSON from lib/course.ts) into the lesson page.
//   node scripts/learn-repo/render.mjs course.json out.html
import { readFileSync, writeFileSync } from 'node:fs'
import { toLesson } from '../../lib/lesson.ts'

const [input, output] = process.argv.slice(2)
const course = JSON.parse(readFileSync(input, 'utf8'))
const template = readFileSync(new URL('../../public/lesson.html', import.meta.url), 'utf8')

// Function replacers: code snippets can contain "$&", which a plain string would expand.
const slug = course.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const title = course.title.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
writeFileSync(
  output,
  template
    .replace('/*COURSE*/null', () => JSON.stringify(toLesson(course)).replace(/</g, '\\u003c'))
    .replaceAll('learn-repo-', () => `learn-${slug}-`)
    .replace(/<title>.*?<\/title>/, () => `<title>${title}</title>`)
)
console.log(output)
