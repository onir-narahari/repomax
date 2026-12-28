import { describe, expect, it } from 'vitest'
import { searchPrepRepos, sortPrepRepos } from '@/lib/prep-repos'
import type { GitHubUserRepo } from '@/types'

const repo = (name: string, pushedAt: string | undefined, extra: Partial<GitHubUserRepo> = {}): GitHubUserRepo => ({
  name, htmlUrl: `https://github.com/sam/${name}`, language: 'Python', stars: 0, updatedAt: '2025-01-01', pushedAt, size: 100, description: null, topics: [], ...extra,
})
const githubRepos = [
  repo('SDS315HW3', '2026-12-20'),
  repo('old-app', '2022-01-01', { description: 'My first app' }),
  repo('chess-bot', '2026-10-01', { description: 'Plays chess' }),
  repo('no-push-date', undefined),
  repo('api', '2026-12-01', { updatedAt: '2023-01-01' }),
]
const names = (rs: Array<{ repo: string }>) => rs.map((r) => r.repo.split('/')[1])
const sort = (extra: Partial<Parameters<typeof sortPrepRepos>[0]> = {}) => sortPrepRepos({ courses: [], githubRepos, scoredUrls: [], ...extra })

describe('interview prep repo picks', () => {
  it('goes by the latest commit and leaves coursework for last', () => {
    const { all, suggested } = sort()
    expect(names(all)).toEqual(['api', 'chess-bot', 'no-push-date', 'old-app', 'SDS315HW3'])
    expect(names(suggested)).toEqual(['api', 'chess-bot', 'no-push-date'])
  })

  it('moves started courses out of the suggestions and lists every repo once', () => {
    const { all, started, suggested } = sort({
      courses: [{ repo: 'Sam/Chess-Bot', status: 'ready', lessonsDone: 1, lessonsTotal: 4, buildPercent: null }],
      scoredUrls: ['https://github.com/Sam/API', 'https://github.com/kim/shared'],
    })
    expect(names(started)).toEqual(['Chess-Bot'])
    expect(names(suggested)).toEqual(['api', 'no-push-date', 'old-app'])
    expect(all).toHaveLength(githubRepos.length + 1)
  })

  it('searches names, languages and descriptions', () => {
    const { all } = sort()
    expect(names(searchPrepRepos(all, 'CHESS'))).toEqual(['chess-bot'])
    expect(names(searchPrepRepos(all, 'python first'))).toEqual(['old-app'])
    expect(searchPrepRepos(all, 'nope')).toEqual([])
  })
})
