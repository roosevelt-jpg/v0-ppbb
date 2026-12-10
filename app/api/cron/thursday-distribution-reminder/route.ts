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
 * Manual / backup entry for Thursday-distribution registration pushes.
 * Normal schedule is driven by the hourly event-reminders cron:
 *   Wednesday ~18:00 and Thursday ~08:00 Asia/Dubai.
 * Auth: Authorization Bearer CRON_SECRET.
 * Optional: ?force=1&slot=wednesday_evening|thursday_morning
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const force = request.nextUrl.searchParams.get('force') === '1'
    const slotParam = request.nextUrl.searchParams.get('slot')
    const forceSlot =
      slotParam === 'wednesday_evening' || slotParam === 'thursday_morning'
        ? slotParam
        : undefined
    const result = await runThursdayDistributionReminder({
      force,
      forceSlot: force ? forceSlot || 'wednesday_evening' : undefined,
    })
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[cron/thursday-distribution-reminder]', error)
    return NextResponse.json(
      { error: 'Failed to send Thursday distribution reminder' },
      { status: 500 }
    )
  }
}
