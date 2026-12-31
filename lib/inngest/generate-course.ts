import { NonRetriableError } from 'inngest'
import { inngest } from './client'
import { fetchTree } from '@/lib/code-index'
import {
  assembleCourse,
  checkModule,
  checkPlan,
  detailCourse,
  dropWrong,
  fixModule,
  loadSources,
  moduleSource,
  outlineCourse,
  pickFiles,
  planCourse,
  projectText,
  readableFiles,
  reviewModule,
  resolveModule,
  salvageModule,
  studyRepo,
  wholeRepo,
  writeModule,
  type CourseModule,
  type Notes,
  type CoursePlan,
  type ModuleDraft,
  type Review,
} from '@/lib/course'
import { getCourse, refundFailedCourse, reportBuild, saveCourse, type BuildProgress } from '@/lib/course-store'
import { fetchRepoContext } from '@/lib/github'

// First try plus rewrites. After the last one, cards that still fail are left out.
const MAX_ATTEMPTS = 4
const MIN_MODULES = 3
// Drafts the fact check may send back. After that, wrong cards are left out instead of making the student wait.
const MAX_REWRITES = 2

// For the wait screen.
const seen = (files: Array<{ path: string }>) => ({ files: files.slice(0, 40).map((f) => f.path), fileCount: files.length })
// The notes often end a sentence with the files it came from, which nobody waiting needs.
const learned = (notes: Notes) => ({ does: notes.whatItDoes.replace(/\s*\([^()]*\.\w+[^()]*\)/g, ''), parts: notes.parts.slice(0, 5).map(({ name, job }) => ({ name, job })) })

/**
 * Course requested → generate it from the repo's real source at one commit.
 *
 *   explore → study → outline → plan → (replan) → every module at once: write → review → (fix) → save
 *
 * One model call per step, so each fits the step time limit and a failure
 * only repeats that call. Files are read once, by blob SHA, and capped in size
 * so they fit in a step's saved output.
 */
export const generateCourse = inngest.createFunction(
  {
    id: 'generate-course',
    retries: 2,
    // One run per commit. Not `concurrency`: that counts steps, so it would make the lessons wait for each other.
    singleton: { mode: 'skip', key: 'event.data.owner + "/" + event.data.repo + "@" + event.data.sha' },
    onFailure: async ({ event, error }) => {
      const { owner, repo, sha } = event.data.event.data
      console.error('[RepoMax] course generation failed:', `${owner}/${repo}@${sha}`, error.message)
      await saveCourse(owner, repo, sha, { status: 'failed', error: /^[A-Z_]+$/.test(error.message) ? error.message : 'COURSE_FAILED' })
      // Students get one free course, so a build that failed must not use it up.
      await refundFailedCourse(owner, repo, sha)
    },
  },
  { event: 'course/requested' },
  async ({ event, step }) => {
    const { owner, repo, sha } = event.data
    // Called inside steps, as their last act, so replays don't report twice.
    // The percentages follow how long each part usually takes.
    const report = (percent: number, label: string, found: Omit<BuildProgress, 'percent' | 'label'>) => reportBuild(owner, repo, sha, { percent: Math.round(percent), label, ...found })

    // Two people can ask at the same moment; the second run finds the first one's course.
    const done = await step.run('check-existing', async () => (await getCourse(owner, repo, { sha }))?.status === 'ready')
    if (done) return { skipped: true }

    const repoInfo = await step.run('explore', async () => {
      const [tree, context] = await Promise.all([fetchTree(owner, repo, sha), fetchRepoContext(owner, repo)])
      const files = readableFiles(tree)
      if (files.length === 0) throw new NonRetriableError('NO_SOURCE_CODE')
      const about = { name: context.name, readme: context.readme, dependencies: context.dependencies, commits: context.recentCommits }
      const paths = wholeRepo(files) ?? (await pickFiles(files, context.readme))
      const picked = new Set(paths)
      const chosen = files.filter((f) => picked.has(f.path))
      await report(7, `Reading ${chosen.length} files`, seen(chosen))
      return { about, files: chosen, allPaths: tree.map((f) => f.path).slice(0, 5000) }
    })
    const { about, files, allPaths } = repoInfo
    // Read once and kept for the whole run: one GitHub request per file, not per step.
    const sources = await step.run('read-files', async () => {
      const loaded = await loadSources(owner, repo, files)
      await report(10, 'Working out how your code fits together', seen(files))
      return loaded
    })
    if (Object.keys(sources).length === 0) throw new Error('GITHUB_ERROR')
    const project = projectText(about, sources, allPaths)

    const notes = await step.run('study', async () => {
      const notes = await studyRepo(project, sources)
      await report(28, 'Choosing what to teach', { ...seen(files), about: learned(notes) })
      return notes
    })

    const outline = await step.run('outline', async () => {
      const outline = await outlineCourse(project, notes, sources)
      await report(42, `Planning ${outline.modules.length} lessons`, { ...seen(files), about: learned(notes), lessons: outline.modules.map((m) => ({ title: m.title })) })
      return outline
    })

    let course: CoursePlan | null = null
    let lastPlan: { previous: CoursePlan; errors: string[] } | undefined
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !course; attempt++) {
      const { draft, errors } = await step.run(`plan-${attempt}`, async () => {
        const draft = await (lastPlan ? planCourse(project, notes, sources, lastPlan) : detailCourse(project, notes, sources, outline))
        const errors = checkPlan(draft, sources, notes)
        if (errors.length === 0) await report(52, `Writing ${draft.modules.length} lessons`, { ...seen(files), lessons: draft.modules.map((m) => ({ title: m.title, state: 'writing' })) })
        return { draft, errors }
      })
      if (errors.length === 0) course = draft
      lastPlan = { previous: draft, errors }
    }
    if (!course) throw new NonRetriableError('COURSE_PLAN_INVALID')
    const plan = course

    // All lessons at once: the wait is the slowest lesson, not the sum of them.
    // That's up to six ~60k-token calls together (reused text counts too), so the OpenAI key needs a limit well above 400k tokens a minute.
    const drafted = new Set<number>()
    const checked = new Set<number>()
    const reportLessons = (written: Set<number>, right: Set<number>) => {
      const [total, wrote, done] = [plan.modules.length, written.size, right.size]
      const label = wrote < total ? `Writing lessons: ${wrote} of ${total} written` : `Checking facts: ${done} of ${total} lessons done`
      return report(52 + (24 * wrote + 22 * done) / total, label, {
        ...seen(files),
        lessons: plan.modules.map((m, i) => ({ title: m.title, state: right.has(i) ? 'done' : written.has(i) ? 'checking' : 'writing' })),
      })
    }
    const lessons = await Promise.all(plan.modules.map(async (brief, i) => {
      let dropped = 0
      // `wrong` is set when replacing the parts it names is enough.
      let last: { previous: ModuleDraft; errors: string[]; wrong?: Review } | undefined
      // Parts replaced since the last review; undefined when the whole lesson still needs one.
      let changed: Pick<Review, 'badCards' | 'badQuestions'> | undefined
      let written: CourseModule | null = null
      let reviews = 0
      // The opening lesson says what the project is, so it gets extra tries.
      const tries = i === 0 ? MAX_ATTEMPTS + 2 : MAX_ATTEMPTS
      for (let attempt = 1; attempt <= tries && !written; attempt++) {
        const result = await step.run(`write-${i + 1}-${attempt}`, async () => {
          const from = moduleSource(about, brief, sources, allPaths)
          const draft = last?.wrong ? await fixModule(project, plan, i, from, last.previous, last.wrong) : await writeModule(project, plan, i, from, last)
          const { errors, badCards, badQuestions, fixable } = checkModule(draft, brief, from)
          await reportLessons(new Set([...drafted, i]), checked)
          const usable = errors.length === 0 ? draft : attempt === tries ? salvageModule(draft, brief, from) : null
          return {
            draft,
            errors,
            wrong: fixable ? { errors, badCards, badQuestions } : undefined,
            module: usable && resolveModule(usable, brief, from),
            dropped: usable ? draft.cards.length - usable.cards.length : 0,
          }
        })
        drafted.add(i)
        dropped += result.dropped
        const fixed = last?.wrong
        if (!fixed) changed = undefined
        else if (changed) changed = { badCards: [...changed.badCards, ...fixed.badCards], badQuestions: [...changed.badQuestions, ...fixed.badQuestions] }
        last = { previous: result.draft, errors: result.errors, wrong: result.wrong }
        const candidate = result.module
        if (!candidate) continue

        // The format is right; now check that what it teaches is true.
        const review = await step.run(`review-${i + 1}-${attempt}`, async () => {
          const review = await reviewModule(project, candidate, brief, sources, changed)
          if (review.errors.length === 0) await reportLessons(drafted, new Set([...checked, i]))
          return review
        })
        reviews++
        changed = { badCards: [], badQuestions: [] }
        if (review.errors.length === 0) written = candidate
        // A wrong opening card gets one more rewrite: the lesson makes no sense without it.
        // Null when too little would be left to be a lesson, so that one is still rewritten too.
        else if (reviews > MAX_REWRITES + Number(review.badCards.includes(0)) || attempt === tries) written = dropWrong(candidate, review)
        if (written) dropped += candidate.cards.length - written.cards.length
        if (written) checked.add(i)
        last = { previous: result.draft, errors: review.errors, wrong: review }
      }
      return { written, dropped }
    }))
    // One lesson that won't come right shouldn't cost the student the rest.
    const modules = lessons.flatMap((l) => l.written ?? [])
    const skipped = plan.modules.filter((_, i) => !lessons[i].written).map((m) => m.id)
    const dropped = lessons.reduce((sum, l) => sum + l.dropped, 0)
    if (modules.length < MIN_MODULES) throw new NonRetriableError('COURSE_MODULE_INVALID')

    await step.run('save', () => saveCourse(owner, repo, sha, { status: 'ready', course: assembleCourse(plan, modules) }))
    return { modules: modules.length, filesRead: files.length, droppedCards: dropped, skipped }
  }
)
