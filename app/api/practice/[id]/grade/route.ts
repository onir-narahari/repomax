import { NextRequest, NextResponse } from 'next/server'
import { gradeAnswers } from '@/lib/practice'
import { answersOf, claimGrading, getPractice, reopenPractice, saveGrade, statusOf, toView } from '@/lib/practice-store'
import { createClient } from '@/lib/supabase-server'

export const maxDuration = 120

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })

// POST /api/practice/:id/grade: grades all three answers, once. If grading
// fails the answers are kept, so the student can press the button again.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { data } = await (await createClient()).auth.getUser()
  if (!data.user) return fail('NOT_SIGNED_IN', 401)
  try {
    const { id } = await params
    const row = await getPractice(id, data.user.id)
    if (!row) return fail('NOT_FOUND', 404)
    if (row.status === 'graded') return NextResponse.json({ practice: toView(row) })
    const answers = answersOf(row)
    if (statusOf(row) !== 'ready' || !row.questions || !row.evidence) return fail('NOT_OPEN', 409)
    if (answers.some((a) => a === null)) return fail('NOT_FINISHED', 409)
    if (!(await claimGrading(row))) return fail('NOT_OPEN', 409)
    try {
      // Read again: an answer saved just before the claim must be the one graded.
      const latest = (await getPractice(row.id, data.user.id)) ?? row
      const grade = await gradeAnswers(row.questions, answersOf(latest).map((a) => a ?? ''), row.evidence)
      await saveGrade(row.id, grade)
      return NextResponse.json({ practice: toView({ ...latest, status: 'graded', grade }) })
    } catch (err) {
      await reopenPractice(row.id)
      throw err
    }
  } catch (err) {
    console.error('[RepoMax] practice grading failed:', err)
    return fail('GRADE_ERROR', 500)
  }
}
