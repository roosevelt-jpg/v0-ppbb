import { Timestamp } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { isCharityVolunteerEvent } from '@/lib/charity-event'
import { notifyAllSubscribers } from '@/lib/push-notifications-server'
import { notifyMembersInApp } from '@/lib/in-app-notifications'

export type DistributionReminderSlot = 'wednesday_evening' | 'thursday_morning'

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

function dubaiParts(now = new Date()): { weekday: number; hour: number; dayKey: string } {
  const weekdayLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dubai',
    weekday: 'short',
  }).format(now)
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    hour: 'numeric',
    hour12: false,
  }).format(now)
  const dayKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  return {
    weekday: map[weekdayLabel] ?? -1,
    hour: Number(hourStr),
    dayKey,
  }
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

/** Wednesday evening ~18:00 Asia/Dubai; Thursday morning ~08:00 Asia/Dubai. */
export function resolveDistributionReminderSlot(
  now = new Date()
): DistributionReminderSlot | null {
  const { weekday, hour } = dubaiParts(now)
  // Hourly cron: catch a 60-minute window around the target hour.
  if (weekday === 3 && hour === 18) return 'wednesday_evening'
  if (weekday === 4 && hour === 8) return 'thursday_morning'
  return null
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

function copyForSlot(slot: DistributionReminderSlot): { title: string; body: string } {
  if (slot === 'thursday_morning') {
    return {
      title: 'Thursday distribution is tonight',
      body: "Register now if you haven't already. Turn on Allow Push Notifications so you never miss a reminder.",
    }
  }
  return {
    title: 'Thursday distribution is tomorrow',
    body: "Register tonight for tomorrow's distribution. Turn on Allow Push Notifications so you never miss a Wednesday reminder.",
  }
}

export type DistributionReminderResult = {
  ran: boolean
  skipped?: string
  slot: DistributionReminderSlot | null
  weekKey: string
  eventId: string | null
  sent: number
  skippedPush: number
}

/**
 * Reminds members to register for Thursday night distribution.
 * Slots: Wednesday evening + Thursday morning (Asia/Dubai).
 * Idempotent per week+slot unless `force` is true.
 */
export async function runThursdayDistributionReminder(opts?: {
  force?: boolean
  forceSlot?: DistributionReminderSlot
  now?: Date
}): Promise<DistributionReminderResult> {
  const now = opts?.now || new Date()
  const weekKey = dubaiWeekKey(now)
  const slot = opts?.forceSlot || resolveDistributionReminderSlot(now)

  if (!slot && !opts?.force) {
    return {
      ran: false,
      skipped: 'Outside Wednesday evening / Thursday morning windows (Asia/Dubai)',
      slot: null,
      weekKey,
      eventId: null,
      sent: 0,
      skippedPush: 0,
    }
  }

  const activeSlot: DistributionReminderSlot =
    slot || opts?.forceSlot || 'wednesday_evening'
  const receiptId = `thursday-distribution-${weekKey}-${activeSlot}`
  const db = getAdminDb()

  if (!opts?.force) {
    const existing = await db.collection('cronReceipts').doc(receiptId).get()
    if (existing.exists) {
      return {
        ran: false,
        skipped: `Already sent ${activeSlot} this week`,
        slot: activeSlot,
        weekKey,
        eventId: null,
        sent: 0,
        skippedPush: 0,
      }
    }
  }

  const event = await findUpcomingThursdayDistribution()
  const clickAction = event ? `/events/${event.id}` : '/events'
  const { title, body } = copyForSlot(activeSlot)

  const result = await notifyAllSubscribers(
    { title, body },
    {
      type: 'event_reminder',
      click_action: clickAction,
      slot: activeSlot,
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
      slot: activeSlot,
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
    slot: activeSlot,
    weekKey,
    eventId: event?.id || null,
    sent: result.sent,
    skippedPush: result.skipped,
  }
}
