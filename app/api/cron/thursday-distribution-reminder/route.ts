import { NextRequest, NextResponse } from 'next/server'
import { runThursdayDistributionReminder } from '@/lib/thursday-distribution-reminder'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

function isAuthorized(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET || ''
  const authHeader = request.headers.get('authorization') || ''
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
  const headerSecret = request.headers.get('x-vercel-cron-secret') || ''
  if (!cronSecret) {
    return Boolean(request.headers.get('x-vercel-cron') === '1' || bearer || headerSecret)
  }
  return bearer === cronSecret || headerSecret === cronSecret
}

/**
 * Weekly job (AWS host crontab via deploy.yml).
 * Every Wednesday (Asia/Dubai): push + in-app reminder to register for Thursday distribution.
 * Auth: Authorization Bearer CRON_SECRET.
 * Optional: ?force=1 to resend in the same week (still requires auth).
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const force = request.nextUrl.searchParams.get('force') === '1'
    const result = await runThursdayDistributionReminder({ force })
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[cron/thursday-distribution-reminder]', error)
    return NextResponse.json(
      { error: 'Failed to send Thursday distribution reminder' },
      { status: 500 }
    )
  }
}
