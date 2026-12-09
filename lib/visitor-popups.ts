/** Client helpers for returning-visitor engagement popups (Dubai calendar). */

export type EngagementPopupKind = 'subscribe' | 'survey' | 'wednesday_distribution'

export const VISIT_COUNT_KEY = 'pb-visit-count'
export const FIRST_VISIT_KEY = 'pb-first-visit-at'
export const NEWSLETTER_EMAIL_KEY = 'pb-newsletter-email'
export const NEWSLETTER_DISMISS_KEY = 'pb-newsletter-dismissed-until'
export const SURVEY_DISMISS_KEY = 'pb-survey-dismissed-until'
export const WEDNESDAY_WEEK_KEY = 'pb-wednesday-prompt-week'

export function dubaiWeekday(now = new Date()): number {
  // 0 Sun … 3 Wed … 6 Sat in Asia/Dubai
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dubai',
    weekday: 'short',
  }).format(now)
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  }
  return map[label] ?? now.getDay()
}

/** ISO-like week key for Asia/Dubai so the Wednesday prompt shows once per week. */
export function dubaiWeekKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = Number(parts.find((p) => p.type === 'year')?.value)
  const m = Number(parts.find((p) => p.type === 'month')?.value)
  const d = Number(parts.find((p) => p.type === 'day')?.value)
  const utc = Date.UTC(y, m - 1, d)
  const dayNum = new Date(utc).getUTCDay() || 7
  const thursday = new Date(utc)
  thursday.setUTCDate(thursday.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

export function readVisitCount(): number {
  try {
    return Math.max(0, Number(localStorage.getItem(VISIT_COUNT_KEY) || '0') || 0)
  } catch {
    return 0
  }
}

/** Call once per page load; returns the updated count. */
export function bumpVisitCount(): number {
  try {
    const next = readVisitCount() + 1
    localStorage.setItem(VISIT_COUNT_KEY, String(next))
    if (!localStorage.getItem(FIRST_VISIT_KEY)) {
      localStorage.setItem(FIRST_VISIT_KEY, String(Date.now()))
    }
    return next
  } catch {
    return 1
  }
}

function dismissedUntil(key: string): boolean {
  try {
    const until = Number(localStorage.getItem(key) || '0')
    return until > Date.now()
  } catch {
    return false
  }
}

export function dismissForDays(key: string, days: number) {
  try {
    localStorage.setItem(key, String(Date.now() + days * 24 * 60 * 60 * 1000))
  } catch {
    /* ignore */
  }
}

export function hasNewsletterEmail(): boolean {
  try {
    return Boolean(localStorage.getItem(NEWSLETTER_EMAIL_KEY))
  } catch {
    return false
  }
}

export function markNewsletterEmail(email: string) {
  try {
    localStorage.setItem(NEWSLETTER_EMAIL_KEY, email.trim().toLowerCase())
  } catch {
    /* ignore */
  }
}

export function wednesdayAlreadyShown(now = new Date()): boolean {
  try {
    return localStorage.getItem(WEDNESDAY_WEEK_KEY) === dubaiWeekKey(now)
  } catch {
    return false
  }
}

export function markWednesdayShown(now = new Date()) {
  try {
    localStorage.setItem(WEDNESDAY_WEEK_KEY, dubaiWeekKey(now))
  } catch {
    /* ignore */
  }
}

/**
 * Choose which popup to show.
 * Wednesday distribution reminder wins for everyone that day.
 * Returning visitors (2+ visits) get subscribe, then survey.
 */
export function chooseEngagementPopup(opts: {
  visitCount: number
  newsletterSubscribed?: boolean
  now?: Date
}): EngagementPopupKind | null {
  const now = opts.now || new Date()

  if (dubaiWeekday(now) === 3 && !wednesdayAlreadyShown(now)) {
    return 'wednesday_distribution'
  }

  if (opts.visitCount < 2) return null

  const subscribed = opts.newsletterSubscribed || hasNewsletterEmail()
  if (!subscribed && !dismissedUntil(NEWSLETTER_DISMISS_KEY)) {
    return 'subscribe'
  }

  if (!dismissedUntil(SURVEY_DISMISS_KEY)) {
    return 'survey'
  }

  return null
}
