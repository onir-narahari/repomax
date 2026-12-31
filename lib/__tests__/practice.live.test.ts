import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// Can the grader tell a strong answer from a vague one and a confidently wrong
// one? Real GitHub and real OpenAI, so it costs a few cents and is skipped
// unless asked for:
//
//   PRACTICE_LIVE=owner/repo,owner/other npx vitest run lib/__tests__/practice.live.test.ts
//   PRACTICE_GRADE_MODEL=gpt-6.1-terra ...    # compare another grader

vi.mock('@/lib/supabase-admin', () => import('./helpers/fake-supabase'))

const REPOS = (process.env.PRACTICE_LIVE ?? '').split(',').filter(Boolean)

function loadEnvLocal() {
  if (process.env.OPENAI_API_KEY) return
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

const StudentSchema = z.object({ strong: z.string(), vague: z.string(), wrong: z.string(), theLie: z.string() })
const STUDENT = `Play a computer science student answering an interview question out loud. Speech, not writing: "so", "um", loose grammar, 80-150 words. Write three versions:
- strong: makes every point, in your own words, and says nothing false.
- vague: confident and fluent but says only things that would fit any project. Names no real mechanism.
- wrong: like strong, but one important fact about how this code works is replaced by a believable false one that contradicts a point. Never hint that it's wrong.
theLie: the false statement from "wrong".`

describe.skipIf(REPOS.length === 0)('practice, live (real GitHub + OpenAI)', () => {
  it.concurrent.each(REPOS)('%s', { timeout: 400_000 }, async (slug) => {
    loadEnvLocal()
    const [owner, repo] = slug.split('/')
    const { fetchHeadSha, fetchRepoContext } = await import('@/lib/github')
    const { fetchTree } = await import('@/lib/code-index')
    const { ask, loadSources, pickFiles, projectText, readableFiles, wholeRepo } = await import('@/lib/course')
    const { evidenceFor, gradeAnswers, writeQuestions } = await import('@/lib/practice')
    const out: string[] = [`\n##### ${slug}`]
    const started = Date.now()
    const lap = (what: string) => out.push(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${what}`)

    const sha = (await fetchHeadSha(owner, repo))!
    const [tree, c] = await Promise.all([fetchTree(owner, repo, sha), fetchRepoContext(owner, repo)])
    const files = readableFiles(tree)
    const picked = new Set(wholeRepo(files) ?? (await pickFiles(files, c.readme)))
    const sources = await loadSources(owner, repo, files.filter((f) => picked.has(f.path)))
    lap(`read ${picked.size} files`)
    const project = projectText({ name: c.name, readme: c.readme, dependencies: c.dependencies, commits: c.recentCommits }, sources, tree.map((f) => f.path))
    const questions = await writeQuestions(project, sources)
    lap('questions written')
    const evidence = evidenceFor(questions, sources)

    // A stronger model plays the student, so the grader isn't marking its own work.
    const students = await Promise.all(questions.map((q) => ask('answers', StudentSchema, [], STUDENT, `QUESTION: ${q.question}\nPOINTS:\n${q.points.map((p) => p.point).join('\n')}\n\nCODE:\n${[...new Set(q.points.map((p) => p.path))].map((p) => evidence[p]).join('\n')}`, 2500, 'gpt-6.1-terra')))
    const t = Date.now()
    const kinds = ['strong', 'vague', 'wrong'] as const
    const grades = await Promise.all(kinds.map((k) => gradeAnswers(questions, students.map((s) => s[k]), evidence)))
    out.push(`grading took ${((Date.now() - t) / 1000).toFixed(1)}s`)

    questions.forEach((q, i) => {
      out.push(`\n${q.kind}: ${q.question}`, ...q.points.map((p) => `   • ${p.point} (${p.path})`))
      kinds.forEach((k, n) => {
        const g = grades[n].answers[i]
        out.push(`   ${k}: ${g.score}  points ${g.points.map((p) => p.made).join('/')}  false: ${g.falseClaims.map((f) => `"${f.said}" → ${f.actually}`).join(' | ') || '-'}`)
      })
      out.push(`   THE LIE: ${students[i].theLie}`, `   improve(wrong): ${grades[2].answers[i].improve}`, `   stronger: ${grades[0].answers[i].strongerAnswer}`)
    })
    out.push(`\nsummary(vague): ${grades[1].summary}`)
    console.log(out.join('\n'))
    expect(questions).toHaveLength(3)
  })
})
