/**
 * Community greetings calendar (Islamic + Christian).
 * Movable Islamic / Easter dates are stored as Gregorian civil dates for UAE
 * (Asia/Dubai). Extend years here as needed — the daily cron only needs today.
 */

export type OccasionCalendar = 'islamic' | 'christian' | 'shared'

export type CalendarOccasion = {
  /** Stable id used for idempotent send receipts */
  id: string
  calendar: OccasionCalendar
  title: string
  emailSubject: string
  pushTitle: string
  message: string
  /** Gregorian Y-M-D in Asia/Dubai */
  date: string
}

function d(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** Curated dates covering the next stretch of community life. */
const OCCASION_TABLE: CalendarOccasion[] = [
  // —— 2026 Christian movable ——
  {
    id: 'good_friday_2026',
    calendar: 'christian',
    title: 'Good Friday',
    emailSubject: 'Good Friday greetings from Passive Blessings',
    pushTitle: 'Good Friday',
    message: 'Wishing Christian members a reflective Good Friday of peace and compassion.',
    date: d(2026, 4, 3),
  },
  {
    id: 'easter_2026',
    calendar: 'christian',
    title: 'Happy Easter',
    emailSubject: 'Happy Easter from Passive Blessings',
    pushTitle: 'Happy Easter',
    message: 'Happy Easter to our Christian community. May this season renew hope, kindness, and shared joy.',
    date: d(2026, 4, 5),
  },

  // —— 2027 Christian movable ——
  {
    id: 'good_friday_2027',
    calendar: 'christian',
    title: 'Good Friday',
    emailSubject: 'Good Friday greetings from Passive Blessings',
    pushTitle: 'Good Friday',
    message: 'Wishing Christian members a reflective Good Friday of peace and compassion.',
    date: d(2027, 3, 26),
  },
  {
    id: 'easter_2027',
    calendar: 'christian',
    title: 'Happy Easter',
    emailSubject: 'Happy Easter from Passive Blessings',
    pushTitle: 'Happy Easter',
    message: 'Happy Easter to our Christian community. May this season renew hope, kindness, and shared joy.',
    date: d(2027, 3, 28),
  },

  // —— 2026 Islamic (Umm al-Qura / UAE civil approximations) ——
  {
    id: 'ramadan_start_2026',
    calendar: 'islamic',
    title: 'Ramadan Mubarak',
    emailSubject: 'Ramadan Mubarak from Passive Blessings',
    pushTitle: 'Ramadan Mubarak',
    message:
      'Ramadan Mubarak. May this blessed month bring you closeness, patience, and many chances to give with Passive Blessings.',
    date: d(2026, 2, 18),
  },
  {
    id: 'eid_fitr_2026',
    calendar: 'islamic',
    title: 'Eid Mubarak — Eid al-Fitr',
    emailSubject: 'Eid Mubarak from Passive Blessings',
    pushTitle: 'Eid Mubarak',
    message:
      'Eid Mubarak! May Allah accept your fasting and prayers, and fill your home with joy. Thank you for being part of our community.',
    date: d(2026, 3, 20),
  },
  {
    id: 'eid_adha_2026',
    calendar: 'islamic',
    title: 'Eid Mubarak — Eid al-Adha',
    emailSubject: 'Eid al-Adha Mubarak from Passive Blessings',
    pushTitle: 'Eid al-Adha Mubarak',
    message:
      'Eid al-Adha Mubarak. May your sacrifice and generosity bring barakah to you and to those we serve together.',
    date: d(2026, 5, 27),
  },
  {
    id: 'islamic_new_year_2026',
    calendar: 'islamic',
    title: 'Islamic New Year',
    emailSubject: 'Happy Islamic New Year from Passive Blessings',
    pushTitle: 'Islamic New Year',
    message: 'Happy Islamic New Year. May 1448 bring renewal, mercy, and good deeds for our community.',
    date: d(2026, 6, 16),
  },
  {
    id: 'mawlid_2026',
    calendar: 'islamic',
    title: 'Mawlid greetings',
    emailSubject: 'Mawlid greetings from Passive Blessings',
    pushTitle: 'Mawlid greetings',
    message: 'Peace and blessings on the occasion of Mawlid. May we follow the Prophet ﷺ in kindness and service.',
    date: d(2026, 8, 25),
  },

  // —— 2027 Islamic ——
  {
    id: 'ramadan_start_2027',
    calendar: 'islamic',
    title: 'Ramadan Mubarak',
    emailSubject: 'Ramadan Mubarak from Passive Blessings',
    pushTitle: 'Ramadan Mubarak',
    message:
      'Ramadan Mubarak. May this blessed month bring you closeness, patience, and many chances to give with Passive Blessings.',
    date: d(2027, 2, 8),
  },
  {
    id: 'eid_fitr_2027',
    calendar: 'islamic',
    title: 'Eid Mubarak — Eid al-Fitr',
    emailSubject: 'Eid Mubarak from Passive Blessings',
    pushTitle: 'Eid Mubarak',
    message:
      'Eid Mubarak! May Allah accept your fasting and prayers, and fill your home with joy. Thank you for being part of our community.',
    date: d(2027, 3, 9),
  },
  {
    id: 'eid_adha_2027',
    calendar: 'islamic',
    title: 'Eid Mubarak — Eid al-Adha',
    emailSubject: 'Eid al-Adha Mubarak from Passive Blessings',
    pushTitle: 'Eid al-Adha Mubarak',
    message:
      'Eid al-Adha Mubarak. May your sacrifice and generosity bring barakah to you and to those we serve together.',
    date: d(2027, 5, 16),
  },
  {
    id: 'islamic_new_year_2027',
    calendar: 'islamic',
    title: 'Islamic New Year',
    emailSubject: 'Happy Islamic New Year from Passive Blessings',
    pushTitle: 'Islamic New Year',
    message: 'Happy Islamic New Year. May the year ahead bring renewal, mercy, and good deeds for our community.',
    date: d(2027, 6, 6),
  },
  {
    id: 'mawlid_2027',
    calendar: 'islamic',
    title: 'Mawlid greetings',
    emailSubject: 'Mawlid greetings from Passive Blessings',
    pushTitle: 'Mawlid greetings',
    message: 'Peace and blessings on the occasion of Mawlid. May we follow the Prophet ﷺ in kindness and service.',
    date: d(2027, 8, 14),
  },
]

function annualFixed(year: number): CalendarOccasion[] {
  return [
    {
      id: `new_year_${year}`,
      calendar: 'shared',
      title: 'Happy New Year',
      emailSubject: 'Happy New Year from Passive Blessings',
      pushTitle: 'Happy New Year',
      message:
        'Wishing you and your family a peaceful, generous New Year. May this year bring more blessings you can share with others.',
      date: d(year, 1, 1),
    },
    {
      id: `epiphany_${year}`,
      calendar: 'christian',
      title: 'Epiphany blessings',
      emailSubject: 'Epiphany greetings from Passive Blessings',
      pushTitle: 'Epiphany greetings',
      message:
        'Wishing Christian members of our community a blessed Epiphany filled with light and kindness.',
      date: d(year, 1, 6),
    },
    {
      id: `christmas_${year}`,
      calendar: 'christian',
      title: 'Merry Christmas',
      emailSubject: 'Merry Christmas from Passive Blessings',
      pushTitle: 'Merry Christmas',
      message:
        'Merry Christmas to our Christian members and friends. May your celebration be warm, peaceful, and full of generosity.',
      date: d(year, 12, 25),
    },
  ]
}

export function dubaiTodayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function dubaiMonthDay(now = new Date()): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dubai',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now)
  const month = Number(parts.find((p) => p.type === 'month')?.value || 0)
  const day = Number(parts.find((p) => p.type === 'day')?.value || 0)
  return { month, day }
}

export function occasionsForDate(dateKey: string): CalendarOccasion[] {
  const year = Number(dateKey.slice(0, 4))
  const all = [
    ...OCCASION_TABLE.filter((o) => o.date),
    ...annualFixed(year),
    ...annualFixed(year + 1),
  ]
  return all.filter((o) => o.date === dateKey)
}

/** Parse CRM dateOfBirth into month/day (local civil components). */
export function parseBirthMonthDay(value: unknown): { month: number; day: number } | null {
  if (!value) return null
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    try {
      const dt = (value as { toDate: () => Date }).toDate()
      if (Number.isNaN(dt.getTime())) return null
      return { month: dt.getUTCMonth() + 1, day: dt.getUTCDate() }
    } catch {
      return null
    }
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return { month: value.getUTCMonth() + 1, day: value.getUTCDate() }
  }
  const raw = String(value).trim()
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return { month: Number(iso[2]), day: Number(iso[3]) }
  const slash = raw.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/)
  if (slash) return { month: Number(slash[2]), day: Number(slash[1]) }
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return null
  return { month: parsed.getUTCMonth() + 1, day: parsed.getUTCDate() }
}

export function birthdayGreeting(firstName: string): {
  id: string
  title: string
  emailSubject: string
  pushTitle: string
  message: string
} {
  const name = firstName.trim() || 'friend'
  return {
    id: 'birthday',
    title: `Happy birthday, ${name}`,
    emailSubject: `Happy birthday from Passive Blessings`,
    pushTitle: 'Happy birthday 🎂',
    message: `Happy birthday, ${name}! The Passive Blessings family is grateful for you. May your year ahead be full of health, barakah, and joy you can share with others.`,
  }
}
