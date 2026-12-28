import { NextResponse } from 'next/server'
import { listUserCourses } from '@/lib/course-store'
import { createClient } from '@/lib/supabase-server'

// GET /api/courses: the signed-in student's courses, for the Interview Prep tab.
export async function GET() {
  const { data } = await (await createClient()).auth.getUser()
  if (!data.user) return NextResponse.json({ error: 'NOT_SIGNED_IN' }, { status: 401 })
  try {
    return NextResponse.json({ courses: await listUserCourses(data.user.id) })
  } catch (err) {
    console.error('[RepoMax] course list failed:', err)
    return NextResponse.json({ error: 'DB_ERROR' }, { status: 500 })
  }
}
