import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const limit = vi.hoisted(() => vi.fn())
vi.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => ({}) } }))
vi.mock('@upstash/ratelimit', () => ({ Ratelimit: class { static slidingWindow() {} limit = limit } }))

describe('checkRateLimit', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.test')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('limits when Redis says so', async () => {
    const { checkRateLimit } = await import('@/lib/ratelimit')
    limit.mockResolvedValueOnce({ success: false })
    expect(await checkRateLimit('sam')).toEqual({ limited: true })
    limit.mockResolvedValueOnce({ success: true })
    expect(await checkRateLimit('sam')).toEqual({ limited: false })
  })

  it('lets requests through when Redis is down', async () => {
    const { checkRateLimit } = await import('@/lib/ratelimit')
    limit.mockRejectedValueOnce(new Error('fetch failed'))
    expect(await checkRateLimit('sam')).toEqual({ limited: false })
  })
})
