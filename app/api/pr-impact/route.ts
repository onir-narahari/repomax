import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase-admin'

// GET /api/pr-impact?repo=owner/name&pr=12
// Latest PR impact report for a pull request (written by the Inngest
// `analyze-pull-request` function). Reports are only made for public repos.
export async function GET(req: NextRequest) {
  const repo = req.nextUrl.searchParams.get('repo')?.toLowerCase()
  const pr = Number(req.nextUrl.searchParams.get('pr'))

  if (!repo || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(repo) || !Number.isInteger(pr) || pr <= 0) {
    return NextResponse.json({ error: 'INVALID_PARAMS' }, { status: 400 })
  }

  const { data, error } = await createAdminClient()
    .from('pr_impact_reports')
    .select('head_sha, risk, report, retrieved_tokens, full_codebase_tokens, files_indexed, created_at')
    .eq('repo', repo)
    .eq('pr_number', pr)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) return NextResponse.json({ error: 'DB_ERROR' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 })
  return NextResponse.json(data)
}
