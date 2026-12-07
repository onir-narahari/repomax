import { Redis } from '@upstash/redis'
import type { AnalyzeResponseOutput } from './schema'

// Redis cache for full analysis results.
//
// Key design: results are keyed by the repo's HEAD commit SHA, not just the
// repo name. A repo's analysis only changes when its content changes, and
// content only changes with a new commit — so a new push produces a new key
// and stale entries are never served. The TTL exists only to bound memory,
// not for correctness.
//
// Every function here is fail-open: no Upstash env vars, or a Redis error,
// means "cache miss" and the caller falls through to the normal LLM path.
// The cache must never be the reason a scan fails.

const CACHE_VERSION = 'v1' // bump when the result shape or prompts change
const TTL_SECONDS = 60 * 60 * 24 * 7

let _redis: Redis | null | undefined
function getRedis(): Redis | null {
  if (_redis !== undefined) return _redis
  _redis =
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN ? Redis.fromEnv() : null
  return _redis
}

export function analysisCacheKey(owner: string, repo: string, sha: string, targetRole?: string): string {
  // GitHub owner/repo names are case-insensitive; roles are free text.
  const role = targetRole?.trim().toLowerCase().replace(/\s+/g, '-') || 'none'
  return `repomax:analysis:${CACHE_VERSION}:${owner.toLowerCase()}/${repo.toLowerCase()}@${sha}:${role}`
}

export async function getCachedAnalysis(key: string): Promise<AnalyzeResponseOutput | null> {
  const redis = getRedis()
  if (!redis) return null
  try {
    // @upstash/redis JSON-deserializes stored objects automatically.
    return (await redis.get<AnalyzeResponseOutput>(key)) ?? null
  } catch (err) {
    console.error('[RepoMax] analysis cache read failed:', err)
    return null
  }
}

export async function setCachedAnalysis(key: string, value: AnalyzeResponseOutput): Promise<void> {
  const redis = getRedis()
  if (!redis) return
  try {
    await redis.set(key, value, { ex: TTL_SECONDS })
  } catch (err) {
    console.error('[RepoMax] analysis cache write failed:', err)
  }
}
