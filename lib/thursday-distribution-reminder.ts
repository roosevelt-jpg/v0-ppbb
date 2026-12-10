import { Timestamp } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { isCharityVolunteerEvent } from '@/lib/charity-event'
import { notifyAllSubscribers } from '@/lib/push-notifications-server'
import { notifyMembersInApp } from '@/lib/in-app-notifications'

function toDate(value: unknown): Date | null {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    try {
      const d = (value as { toDate: () => Date }).toDate()
      return Number.isNaN(d.getTime()) ? null : d
    } catch {
      return null
    }
  }
  const parsed = new Date(value as string | number)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function dubaiWeekday(now = new Date()): number {
  // 0=Sun … 6=Sat in Asia/Dubai
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dubai',
    weekday: 'short',
  }).format(now)
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return map[label] ?? -1
}

function dubaiWeekKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = Number(parts.find((p) => p.type === 'year')?.value)
  const m = Number(parts.find((p) => p.type === 'month')?.value)
  const d = Number(parts.find((p) => p.type === 'day')?.value)
  const utc = new Date(Date.UTC(y, m - 1, d))
  const dayNum = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function distributionScore(data: Record<string, unknown>): number {
  const text = `${data.title || ''} ${data.category || ''} ${data.description || ''} ${
    Array.isArray(data.tags) ? data.tags.join(' ') : ''
  }`.toLowerCase()
  let score = 0
  if (/distribution/.test(text)) score += 5
  if (/weekly|thursday|meal|food|ration|vest/.test(text)) score += 2
  if (isCharityVolunteerEvent(data)) score += 2
  return score
}

export async function findUpcomingThursdayDistribution(): Promise<{
  id: string
  title: string
} | null> {
  const db = getAdminDb()
  const snap = await db.collection('events').where('status', '==', 'published').limit(200).get()
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  let best: { id: string; title: string; date: Date; score: number } | null = null
  for (const docSnap of snap.docs) {
    const data = docSnap.data() as Record<string, unknown>
    const date = toDate(data.startDate) || toDate(data.date)
    if (!date || date < today) continue
    const score = distributionScore(data)
    if (score < 2) continue
    if (!best || score > best.score || (score === best.score && date < best.date)) {
      best = {
        id: docSnap.id,
        title: String(data.title || 'Thursday distribution'),
        date,
        score,
      }
    }
  }
  return best ? { id: best.id, title: best.title } : null
}

/**
 * Wednesday broadcast: remind members to register for Thursday night distribution.
 * Idempotent per Dubai ISO week unless `force` is true.
 */
export async function runThursdayDistributionReminder(opts?: {
  force?: boolean
  now?: Date
}): Promise<{
  ran: boolean
  skipped?: string
  weekKey: string
  eventId: string | null
  sent: number
  skippedPush: number
}> {
  const now = opts?.now || new Date()
  const weekKey = dubaiWeekKey(now)
  const receiptId = `thursday-distribution-${weekKey}`

  if (dubaiWeekday(now) !== 3 && !opts?.force) {
    return {
      ran: false,
      skipped: 'Not Wednesday in Asia/Dubai',
      weekKey,
      eventId: null,
      sent: 0,
      skippedPush: 0,
    }
  }

  const db = getAdminDb()
  if (!opts?.force) {
    const existing = await db.collection('cronReceipts').doc(receiptId).get()
    if (existing.exists) {
      return {
        ran: false,
        skipped: 'Already sent this week',
        weekKey,
        eventId: null,
        sent: 0,
        skippedPush: 0,
      }
    }
  }

  const event = await findUpcomingThursdayDistribution()
  const clickAction = event ? `/events/${event.id}` : '/events'
  const title = 'Thursday distribution is tomorrow'
  const body =
    "Register now for tomorrow night's distribution. Turn on Allow Push Notifications so you never miss a Wednesday reminder."

  const result = await notifyAllSubscribers(
    { title, body },
    {
      type: 'event_reminder',
      click_action: clickAction,
      ...(event ? { eventId: event.id } : {}),
    }
  )

  void notifyMembersInApp({
    title,
    message: body,
    href: clickAction,
    type: 'event_reminder',
  }).catch((err) => console.warn('[thursday-distribution-reminder] in-app fan-out failed:', err))

  await db.collection('cronReceipts').doc(receiptId).set(
    {
      kind: 'thursday_distribution_reminder',
      weekKey,
      eventId: event?.id || null,
      eventTitle: event?.title || null,
      sent: result.sent,
      skipped: result.skipped,
      forced: Boolean(opts?.force),
      sentAt: Timestamp.now(),
    },
    { merge: true }
  )

  return {
    ran: true,
    weekKey,
    eventId: event?.id || null,
    sent: result.sent,
    skippedPush: result.skipped,
  }
}
