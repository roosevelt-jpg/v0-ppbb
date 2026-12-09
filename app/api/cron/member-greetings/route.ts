import { NextRequest, NextResponse } from 'next/server'
import { runMemberGreetingsForToday } from '@/lib/member-greetings'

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
 * Daily job (AWS host crontab via deploy.yml).
 * Sends push + email for Islamic/Christian occasions and CRM birthdays.
 * Auth: Authorization Bearer CRON_SECRET.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await runMemberGreetingsForToday()
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[cron/member-greetings]', error)
    return NextResponse.json({ error: 'Failed to process member greetings' }, { status: 500 })
  }
}
