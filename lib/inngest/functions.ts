import { inngest } from './client'
import { indexRepoInSteps } from './index-repo'
import { fetchRepoContext } from '@/lib/github'
import { fetchCompareDiff, summarizeDiff, formatDiffForPrompt } from '@/lib/code-diff'
import { indexedCodebaseChars } from '@/lib/code-index'
import { retrieveCodeEvidence } from '@/lib/rag'
import { generateContent } from '@/lib/prompt'
import { analysisCacheKey, setCachedAnalysis } from '@/lib/analysis-cache'
import {
  fetchPullRequestFiles,
  findRelatedCode,
  formatPrComment,
  generateImpactReport,
  measureContext,
  postPrComment,
} from '@/lib/pr-impact'
import { createAdminClient } from '@/lib/supabase-admin'

const APP_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://tryrepomax.com'
const prImpactUrl = (owner: string, repo: string, pr: number) =>
  `${APP_URL}/pr-impact?repo=${encodeURIComponent(`${owner}/${repo}`.toLowerCase())}&pr=${pr}`

// Background pipelines, triggered by the GitHub webhook.
//
// Why Inngest: these pipelines make many GitHub calls, embed up to 1,000
// files and call GPT-4o — far too slow for a request/response cycle (GitHub
// gives a webhook 10 seconds). Each `step.run` is a checkpoint: its result is
// saved, and on failure Inngest retries only the failed step.

/**
 * Push to the default branch → re-score the repo with real code as evidence.
 *
 *   analyze-diff → (skip if only assets/config changed) → index the code
 *   → fetch repo context → RAG retrieval → GPT-4o scoring → cache + save
 */
export const deepAnalyzeOnPush = inngest.createFunction(
  {
    id: 'deep-analyze-on-push',
    retries: 3,
    // One run per repo at a time, so back-to-back pushes don't race on the index.
    concurrency: { limit: 1, key: 'event.data.owner + "/" + event.data.repo' },
  },
  { event: 'github/push.received' },
  async ({ event, step }) => {
    const { owner, repo, before, after } = event.data

    const diff = await step.run('analyze-diff', async () => {
      const files = await fetchCompareDiff(owner, repo, before, after)
      const summary = summarizeDiff(files, before, after)
      return { summary, prompt: formatDiffForPrompt(summary, files) }
    })

    if (!diff.summary.meaningful) {
      return { skipped: true, reason: 'no score-relevant changes' }
    }

    const index = await indexRepoInSteps(step, owner, repo, after)
    const context = await step.run('fetch-repo-context', () => fetchRepoContext(owner, repo))
    const rag = await step.run('retrieve-code-evidence', () => retrieveCodeEvidence(index.key))

    const result = await step.run('generate-analysis', () =>
      generateContent(context, undefined, { codeEvidence: rag.evidence, diffContext: diff.prompt })
    )

    await step.run('save-results', async () => {
      // Same key /api/analyze checks, so the next scan of this commit is instant.
      await setCachedAnalysis(analysisCacheKey(owner, repo, after), result)
      const { error } = await createAdminClient().from('repo_scores').insert({
        user_id: null,
        repo_url: `https://github.com/${owner}/${repo}`,
        repo_name: repo,
        score: result.repoScore?.total ?? null,
        label: result.repoScore?.label ?? null,
        summary: result.repoScore?.summary ?? null,
        result,
      })
      if (error) throw new Error(`repo_scores insert failed: ${error.message}`)
    })

    return { score: result.repoScore?.total ?? null, index }
  }
)

/**
 * PR opened / updated → PR impact report.
 *
 *   fetch PR diff → index the PR's head commit → vector-search for related
 *   code in other files → GPT-4o impact report → save (+ optional comment)
 */
export const analyzePullRequest = inngest.createFunction(
  {
    id: 'analyze-pull-request',
    retries: 3,
    concurrency: { limit: 1, key: 'event.data.owner + "/" + event.data.repo' },
    // A burst of pushes to a PR branch → analyze only the latest one.
    debounce: { key: 'event.data.owner + "/" + event.data.repo + "#" + event.data.number', period: '1m' },
  },
  { event: 'github/pull_request.received' },
  async ({ event, step }) => {
    const { owner, repo, number, title, headSha } = event.data

    const diff = await step.run('fetch-pr-diff', async () => {
      const files = await fetchPullRequestFiles(owner, repo, number)
      const summary = summarizeDiff(files, 'base', headSha)
      return { files, summary, prompt: formatDiffForPrompt(summary, files, 10) }
    })

    if (!diff.summary.meaningful) {
      return { skipped: true, reason: 'no code changes' }
    }

    const index = await indexRepoInSteps(step, owner, repo, headSha)

    const related = await step.run('find-related-code', () => findRelatedCode(index.key, diff.files))

    const metrics = await step.run('measure-context', async () => {
      const codebase = await indexedCodebaseChars(index.key)
      return measureContext(diff.prompt, related.evidence, codebase.chars)
    })

    const { report, promptTokens } = await step.run('generate-report', () =>
      generateImpactReport({ title, diffPrompt: diff.prompt, related: related.related, evidence: related.evidence })
    )

    await step.run('save-report', async () => {
      const { error } = await createAdminClient().from('pr_impact_reports').upsert(
        {
          repo: index.key,
          pr_number: number,
          head_sha: headSha,
          risk: report.risk,
          report: { ...report, relatedFiles: related.related },
          retrieved_tokens: metrics.retrievedTokens,
          full_codebase_tokens: metrics.fullCodebaseTokens,
          prompt_tokens: promptTokens,
          files_indexed: index.totalFiles,
        },
        { onConflict: 'repo,pr_number,head_sha' }
      )
      if (error) throw new Error(`pr_impact_reports upsert failed: ${error.message}`)
    })

    // Off by default: commenting on someone else's PR needs a token with access to their repo.
    if (process.env.PR_IMPACT_POST_COMMENTS === 'true') {
      await step.run('post-comment', () => postPrComment(owner, repo, number, formatPrComment(report, diff.summary, metrics, prImpactUrl(owner, repo, number))))
    }

    return { risk: report.risk, relatedFiles: related.related.length, ...metrics }
  }
)

export const functions = [deepAnalyzeOnPush, analyzePullRequest]
