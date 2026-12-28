import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { ProgressSchema, saveProgress } from '@/lib/course-store'
import { createClient } from '@/lib/supabase-server'

const BodySchema = z.object({
  repo: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(200),
  courseId: z.string().max(100),
  progress: ProgressSchema,
  lessonsDone: z.number().int().min(0).max(20),
  lessonsTotal: z.number().int().min(1).max(20),
})

// PUT /api/course/progress: saves how far the signed-in student has got.
export async function PUT(req: NextRequest) {
  const { data } = await (await createClient()).auth.getUser()
  if (!data.user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 })
  const parsed = BodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'INVALID_PARAMS' }, { status: 400 })
  const [owner, repo] = parsed.data.repo.split('/')
  try {
    await saveProgress(data.user.id, owner, repo, parsed.data)
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[RepoMax] progress save failed:', err)
    return NextResponse.json({ error: 'DB_ERROR' }, { status: 500 })
  }
}
