import { repoUrlToSlug } from './repo-url'
import type { UserCourse } from './course-store'
import type { GitHubUserRepo } from '@/types'

// Which repos the Interview Prep tab shows, and in what order. Pure, so it can
// run in the browser and be tested without GitHub.

export interface PrepRepo {
  repo: string // 'owner/repo'
  github?: GitHubUserRepo
  course?: UserCourse
}

export const SUGGESTED = 3
// Coursework and practice repos: rarely what an interviewer asks about.
const COURSEWORK = /hw\d*$|homework|assignment|tutorial|dotfiles|^learn-|^(project|lab|test)[-_]?\d*$|^\./i
const isCoursework = (r: PrepRepo) => COURSEWORK.test(r.repo.split('/')[1])

/** When code was last pushed. GitHub's "updated" date also moves for things like stars, and can miss commits. */
export const lastCommit = (github: GitHubUserRepo) => github.pushedAt ?? github.updatedAt

/** Most recent commits first, coursework after everything else. */
function byRecentCommits(a: PrepRepo, b: PrepRepo): number {
  const time = (r: PrepRepo) => (r.github ? Date.parse(lastCommit(r.github)) : 0)
  return Number(isCoursework(a)) - Number(isCoursework(b)) || time(b) - time(a)
}

/** Every repo once, plus the courses they have and a few to start with. */
export function sortPrepRepos(input: { courses: UserCourse[]; githubRepos: GitHubUserRepo[]; scoredUrls: string[] }) {
  const byKey = new Map<string, PrepRepo>()
  const add = (repo: string, extra: Partial<PrepRepo>) => {
    const key = repo.toLowerCase()
    byKey.set(key, { ...(byKey.get(key) ?? { repo }), ...extra })
  }
  for (const course of input.courses) add(course.repo, course.status === 'none' ? {} : { course })
  for (const github of input.githubRepos) add(repoUrlToSlug(github.htmlUrl), { github })
  for (const url of input.scoredUrls) add(repoUrlToSlug(url), {})

  const found = [...byKey.values()]
  const all = [...found].sort(byRecentCommits)
  return { all, started: found.filter((r) => r.course), suggested: all.filter((r) => !r.course).slice(0, SUGGESTED) }
}

export function searchPrepRepos(repos: PrepRepo[], query: string): PrepRepo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return repos.filter((r) => {
    const text = [r.repo, r.github?.language, r.github?.description, ...(r.github?.topics ?? [])].join(' ').toLowerCase()
    return words.every((w) => text.includes(w))
  })
}
