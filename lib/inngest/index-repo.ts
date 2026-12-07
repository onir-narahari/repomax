import type { GetStepTools } from 'inngest'
import type { inngest } from './client'
import {
  INDEX_BATCH_SIZE,
  deleteIndexedFiles,
  fetchIndexedFiles,
  fetchTree,
  indexFileBatch,
  planIndex,
  repoKey,
} from '@/lib/code-index'

type Step = GetStepTools<typeof inngest>

/**
 * Brings a repo's code index up to date with commit `sha`, as durable
 * Inngest steps:
 *
 *   plan-index        one GitHub tree call + one DB read → what changed
 *   prune-index       drop files that no longer exist
 *   index-batch-N     50 files per step: fetch, chunk, embed, write
 *
 * Splitting by batch is what makes large repos (hundreds to 1,000 files)
 * safe: each step is its own short invocation with its own retries, and a
 * failure in batch 7 retries batch 7 only — batches 1–6 are already saved.
 * Unchanged files (same git blob SHA) are skipped entirely.
 */
export async function indexRepoInSteps(step: Step, owner: string, repo: string, sha: string) {
  const key = repoKey(owner, repo)

  const plan = await step.run('plan-index', async () => {
    const [tree, existing] = await Promise.all([fetchTree(owner, repo, sha), fetchIndexedFiles(key)])
    return planIndex(tree, existing)
  })

  if (plan.toDelete.length > 0) {
    await step.run('prune-index', () => deleteIndexedFiles(key, plan.toDelete))
  }

  let filesIndexed = 0
  let chunksIndexed = 0
  for (let i = 0; i < plan.toIndex.length; i += INDEX_BATCH_SIZE) {
    const batch = plan.toIndex.slice(i, i + INDEX_BATCH_SIZE)
    const result = await step.run(`index-batch-${i / INDEX_BATCH_SIZE}`, () => indexFileBatch(owner, repo, batch))
    filesIndexed += result.files
    chunksIndexed += result.chunks
  }

  return {
    key,
    totalFiles: plan.totalSelected,
    reindexedFiles: filesIndexed,
    reusedFiles: plan.unchanged,
    chunksIndexed,
  }
}
