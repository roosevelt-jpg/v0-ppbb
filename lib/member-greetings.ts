import { Timestamp } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { paragraphs, sendBrandedEmail } from '@/lib/platform-email'
import { addUserNotification } from '@/lib/in-app-notifications'
import { pushToUserSafe } from '@/lib/push-notifications-server'
import { isAccountDeleted } from '@/lib/user-settings'
import {
  birthdayGreeting,
  dubaiMonthDay,
  dubaiTodayKey,
  occasionsForDate,
  parseBirthMonthDay,
  type CalendarOccasion,
} from '@/lib/calendar-occasions'

function siteUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    'https://www.passive-blessings.com'
  ).replace(/\/$/, '')
}

function memberName(data: Record<string, unknown>): string {
  const first = String(data.firstName || '').trim()
  const last = String(data.lastName || '').trim()
  const full = `${first} ${last}`.trim()
  return full || String(data.displayName || data.name || '').trim() || 'friend'
}

function firstName(data: Record<string, unknown>): string {
  const first = String(data.firstName || '').trim()
  if (first) return first
  const display = String(data.displayName || data.name || '').trim()
  return display.split(/\s+/)[0] || 'friend'
}

async function alreadySent(receiptId: string): Promise<boolean> {
  const snap = await getAdminDb().collection('greetingReceipts').doc(receiptId).get()
  return snap.exists
}

async function markSent(receiptId: string, payload: Record<string, unknown>) {
  await getAdminDb()
    .collection('greetingReceipts')
    .doc(receiptId)
    .set(
      {
        ...payload,
        sentAt: Timestamp.now(),
      },
      { merge: true }
    )
}

async function deliverGreeting(opts: {
  userId: string
  email: string
  name: string
  receiptId: string
  subject: string
  pushTitle: string
  message: string
  kind: string
  occasionId: string
}): Promise<'sent' | 'skipped'> {
  if (await alreadySent(opts.receiptId)) return 'skipped'

  const greeting = `Assalamu alaikum ${opts.name},`
  const href = '/dashboard'

  void addUserNotification(opts.userId, {
    title: opts.pushTitle,
    message: opts.message.slice(0, 220),
    href,
    type: 'system_alert',
  }).catch(() => undefined)

  pushToUserSafe(
    opts.userId,
    { title: opts.pushTitle, body: opts.message.slice(0, 140) },
    { type: 'system_alert', click_action: href, kind: opts.kind, occasionId: opts.occasionId }
  )

  if (opts.email) {
    await sendBrandedEmail({
      to: opts.email,
      subject: opts.subject,
      purpose: opts.kind === 'birthday' ? 'Birthday greeting' : 'Community occasion greeting',
      department: 'community',
      userId: opts.userId,
      greeting,
      bodyHtml: paragraphs(opts.message, 'With warm wishes,', 'The Passive Blessings team'),
      cta: { label: 'Open your dashboard', url: `${siteUrl()}${href}` },
    })
  }

  await markSent(opts.receiptId, {
    userId: opts.userId,
    email: opts.email,
    kind: opts.kind,
    occasionId: opts.occasionId,
  })
  return 'sent'
}

async function forEachCommunityMember(
  onUser: (userId: string, data: Record<string, unknown>) => Promise<void>
): Promise<number> {
  const db = getAdminDb()
  let scanned = 0
  let lastId = ''
  // Page by document id — no composite index required.
  for (;;) {
    let q = db.collection('users').orderBy('__name__').limit(80)
    if (lastId) q = q.startAfter(lastId)
    const snap = await q.get()
    if (snap.empty) break
    for (const doc of snap.docs) {
      lastId = doc.id
      scanned += 1
      const data = (doc.data() || {}) as Record<string, unknown>
      if (isAccountDeleted({ ...data, id: doc.id })) continue
      const role = String(data.role || '')
      // Skip pure admin service accounts without member profile email if needed — still greet people with emails.
      if (role === 'admin' && !data.email && !data.firstName) continue
      await onUser(doc.id, data)
    }
    if (snap.size < 80) break
  }
  return scanned
}

export async function runMemberGreetingsForToday(now = new Date()): Promise<{
  dateKey: string
  scanned: number
  occasionSent: number
  birthdaySent: number
  skipped: number
  occasions: string[]
}> {
  const dateKey = dubaiTodayKey(now)
  const { month, day } = dubaiMonthDay(now)
  const occasions = occasionsForDate(dateKey)

  let occasionSent = 0
  let birthdaySent = 0
  let skipped = 0

  const scanned = await forEachCommunityMember(async (userId, data) => {
    const email = String(data.email || data.userEmail || '').trim()
    const name = memberName(data)

    for (const occasion of occasions) {
      const receiptId = `${userId}_${occasion.id}_${dateKey}`
      const result = await deliverGreeting({
        userId,
        email,
        name,
        receiptId,
        subject: occasion.emailSubject,
        pushTitle: occasion.pushTitle,
        message: occasion.message,
        kind: `occasion_${occasion.calendar}`,
        occasionId: occasion.id,
      })
      if (result === 'sent') occasionSent += 1
      else skipped += 1
    }

    const dob = parseBirthMonthDay(data.dateOfBirth)
    if (dob && dob.month === month && dob.day === day) {
      const wish = birthdayGreeting(firstName(data))
      const receiptId = `${userId}_birthday_${dateKey}`
      const result = await deliverGreeting({
        userId,
        email,
        name,
        receiptId,
        subject: wish.emailSubject,
        pushTitle: wish.pushTitle,
        message: wish.message,
        kind: 'birthday',
        occasionId: wish.id,
      })
      if (result === 'sent') birthdaySent += 1
      else skipped += 1
    }
  })

  return {
    dateKey,
    scanned,
    occasionSent,
    birthdaySent,
    skipped,
    occasions: occasions.map((o: CalendarOccasion) => o.id),
  }
}
