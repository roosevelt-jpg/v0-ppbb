import { NextRequest, NextResponse } from 'next/server'
import { FieldValue } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { verifyIdToken } from '@/lib/admin-access-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Body = {
  kind?: string
  name?: string
  email?: string
  activities?: string[]
  rating?: string
  suggestion?: string
  registeredForThursday?: string
  note?: string
  source?: string
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Body | null
    const kind = String(body?.kind || '').trim()
    if (kind !== 'survey' && kind !== 'wednesday_distribution') {
      return NextResponse.json({ success: false, error: 'Invalid feedback kind' }, { status: 400 })
    }

    const header = request.headers.get('authorization') || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    const userId = token ? await verifyIdToken(token) : null

    const name = String(body?.name || '').trim().slice(0, 120)
    const email = String(body?.email || '').trim().toLowerCase()
    if (email && !EMAIL_RE.test(email)) {
      return NextResponse.json({ success: false, error: 'Email looks invalid' }, { status: 400 })
    }

    const activities = Array.isArray(body?.activities)
      ? body!.activities.map((a) => String(a).trim().slice(0, 80)).filter(Boolean).slice(0, 12)
      : []
    const rating = String(body?.rating || '').trim().slice(0, 40)
    const suggestion = String(body?.suggestion || '').trim().slice(0, 2000)
    const registeredForThursday = String(body?.registeredForThursday || '').trim().slice(0, 40)
    const note = String(body?.note || '').trim().slice(0, 1000)

    if (kind === 'survey' && !suggestion && activities.length === 0 && !rating) {
      return NextResponse.json(
        { success: false, error: 'Please answer at least one survey question' },
        { status: 400 }
      )
    }

    if (kind === 'wednesday_distribution' && !registeredForThursday) {
      return NextResponse.json(
        { success: false, error: 'Please tell us if you have registered' },
        { status: 400 }
      )
    }

    const db = getAdminDb()
    const doc = {
      kind,
      name: name || null,
      email: email || null,
      userId: userId || null,
      activities,
      rating: rating || null,
      suggestion: suggestion || null,
      registeredForThursday: registeredForThursday || null,
      note: note || null,
      source: String(body?.source || 'popup').slice(0, 40),
      createdAt: FieldValue.serverTimestamp(),
      timezone: 'Asia/Dubai',
    }

    const ref = await db.collection('communityFeedback').add(doc)

    try {
      const { notifyAdminsPushSafe } = await import('@/lib/push-notifications-server')
      if (kind === 'survey' && suggestion) {
        notifyAdminsPushSafe(
          {
            title: 'New community survey suggestion',
            body: suggestion.slice(0, 120),
          },
          { type: 'admin_alert', click_action: '/admin/contact-submissions' }
        )
      }
    } catch {
      /* optional */
    }

    return NextResponse.json({ success: true, id: ref.id })
  } catch (error) {
    console.error('[community/feedback]', error)
    return NextResponse.json({ success: false, error: 'Could not save feedback' }, { status: 500 })
  }
}
