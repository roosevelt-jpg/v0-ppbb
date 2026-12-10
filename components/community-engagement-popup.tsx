'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { X } from 'lucide-react'
import { useAuth } from '@/lib/auth-context'
import { auth } from '@/lib/firebase'
import {
  NEWSLETTER_DISMISS_KEY,
  SURVEY_DISMISS_KEY,
  bumpVisitCount,
  chooseEngagementPopup,
  dismissForDays,
  markNewsletterEmail,
  markWednesdayShown,
  type EngagementPopupKind,
} from '@/lib/visitor-popups'

const ACTIVITY_OPTIONS = [
  'Thursday distribution',
  'Community events',
  'Volunteering',
  'Marketplace / business',
  'Donations',
  'WhatsApp updates',
] as const

function Shell({
  title,
  eyebrow,
  children,
  onClose,
}: {
  title: string
  eyebrow: string
  children: React.ReactNode
  onClose: () => void
}) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-[70] p-3 sm:p-5 flex justify-center sm:justify-end pointer-events-none">
      <div
        className="pointer-events-auto w-full max-w-md rounded-2xl border border-neutral-200 bg-white text-neutral-900 shadow-2xl p-5"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{eyebrow}</p>
            <h2 className="text-xl font-semibold text-neutral-900 mt-1 font-headline">{title}</h2>
          </div>
          <button
            type="button"
            data-dashboard-control
            className="pb-ghost-btn p-1 rounded-md text-neutral-700 hover:bg-neutral-100"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function CommunityEngagementPopup() {
  const pathname = usePathname()
  const { user, loading } = useAuth()
  const [kind, setKind] = useState<EngagementPopupKind | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [activities, setActivities] = useState<string[]>([])
  const [rating, setRating] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [thursdayAnswer, setThursdayAnswer] = useState<'yes' | 'no' | 'unsure' | ''>('')
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle')
  const [error, setError] = useState('')

  useEffect(() => {
    if (loading) return
    if (!pathname || pathname.startsWith('/admin') || pathname.startsWith('/login')) return

    const visits = bumpVisitCount()
    const profile = user as
      | {
          newsletterSubscribed?: boolean
          newsletterOptOut?: boolean
          email?: string
          firstName?: string
          displayName?: string
        }
      | null

    if (profile?.newsletterSubscribed && profile.newsletterOptOut !== true && profile.email) {
      markNewsletterEmail(profile.email)
    }
    if (profile?.email) setEmail(profile.email)
    if (profile?.firstName) setName(profile.firstName)
    else if (profile?.displayName) setName(String(profile.displayName).split(/\s+/)[0] || '')

    const chosen = chooseEngagementPopup({
      visitCount: visits,
      newsletterSubscribed: Boolean(
        profile?.newsletterSubscribed && profile.newsletterOptOut !== true
      ),
    })
    if (!chosen) return

    const timer = window.setTimeout(() => setKind(chosen), chosen === 'wednesday_distribution' ? 2500 : 5500)
    return () => window.clearTimeout(timer)
  }, [loading, pathname, user])

  if (!kind) return null

  const close = () => {
    if (kind === 'subscribe') dismissForDays(NEWSLETTER_DISMISS_KEY, 14)
    if (kind === 'survey') dismissForDays(SURVEY_DISMISS_KEY, 21)
    if (kind === 'wednesday_distribution') markWednesdayShown()
    setKind(null)
    setStatus('idle')
    setError('')
  }

  const authHeaders = async () => {
    const token = await auth.currentUser?.getIdToken()
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }
  }

  const submitSubscribe = async (event: React.FormEvent) => {
    event.preventDefault()
    setStatus('saving')
    setError('')
    try {
      const res = await fetch('/api/newsletters/subscribe', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ email, name, source: 'returning_popup' }),
      })
      const json = (await res.json().catch(() => null)) as { error?: string; success?: boolean } | null
      if (!res.ok || json?.success === false) {
        setStatus('error')
        setError(json?.error || 'Could not subscribe. Please try again.')
        return
      }
      markNewsletterEmail(email)
      dismissForDays(NEWSLETTER_DISMISS_KEY, 90)
      setStatus('done')
    } catch {
      setStatus('error')
      setError('Could not subscribe. Please try again.')
    }
  }

  const submitSurvey = async (event: React.FormEvent) => {
    event.preventDefault()
    setStatus('saving')
    setError('')
    try {
      const res = await fetch('/api/community/feedback', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          kind: 'survey',
          name,
          email,
          activities,
          rating,
          suggestion,
          source: 'returning_popup',
        }),
      })
      const json = (await res.json().catch(() => null)) as { error?: string; success?: boolean } | null
      if (!res.ok || json?.success === false) {
        setStatus('error')
        setError(json?.error || 'Could not send your answers. Please try again.')
        return
      }
      dismissForDays(SURVEY_DISMISS_KEY, 45)
      setStatus('done')
    } catch {
      setStatus('error')
      setError('Could not send your answers. Please try again.')
    }
  }

  const submitWednesday = async (answer: 'yes' | 'no' | 'unsure') => {
    setThursdayAnswer(answer)
    setStatus('saving')
    setError('')
    try {
      // Ask for push so next Wednesday's reminder can reach them.
      if (answer !== 'yes' && user?.id) {
        try {
          const { requestAndRegisterFCM } = await import('@/lib/fcm-client')
          await requestAndRegisterFCM(user.id)
        } catch {
          /* permission may be denied — still finish the flow */
        }
      }
      await fetch('/api/community/feedback', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          kind: 'wednesday_distribution',
          name,
          email,
          registeredForThursday: answer,
          source: 'wednesday_popup',
        }),
      })
      markWednesdayShown()
      setStatus('done')
    } catch {
      markWednesdayShown()
      setStatus('done')
    }
  }

  const toggleActivity = (value: string) => {
    setActivities((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]
    )
  }

  if (kind === 'subscribe') {
    return (
      <Shell title="Stay close to the community" eyebrow="Welcome back" onClose={close}>
        <p className="text-sm text-neutral-700 mt-2">
          Complete a quick subscription so you never miss Thursday distribution, events, and community news.
        </p>
        {status === 'done' ? (
          <p className="mt-4 text-sm font-medium text-neutral-900">You&apos;re on the list. Jazakallah khair.</p>
        ) : (
          <form onSubmit={(event) => void submitSubscribe(event)} className="mt-4 space-y-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Name (optional)"
              className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm text-neutral-900 bg-white min-h-[44px]"
              autoComplete="name"
            />
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="Email address"
              className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm text-neutral-900 bg-white min-h-[44px]"
              autoComplete="email"
            />
            {error ? <p className="text-sm text-red-700">{error}</p> : null}
            <button
              type="submit"
              disabled={status === 'saving'}
              className="w-full min-h-[44px] rounded-lg bg-neutral-900 text-white font-semibold disabled:opacity-60"
            >
              {status === 'saving' ? 'Saving…' : 'Complete subscription'}
            </button>
          </form>
        )}
      </Shell>
    )
  }

  if (kind === 'survey') {
    return (
      <Shell title="Help shape Passive Blessings" eyebrow="Community survey" onClose={close}>
        <p className="text-sm text-neutral-700 mt-2">
          Tell us which activities matter to you, and suggest what we should do next.
        </p>
        {status === 'done' ? (
          <p className="mt-4 text-sm font-medium text-neutral-900">
            Shukran — your voice helps the community grow.
          </p>
        ) : (
          <form onSubmit={(event) => void submitSurvey(event)} className="mt-4 space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 mb-2">
                What have you joined or follow?
              </p>
              <div className="flex flex-wrap gap-2">
                {ACTIVITY_OPTIONS.map((option) => {
                  const on = activities.includes(option)
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => toggleActivity(option)}
                      className={`min-h-[40px] px-3 rounded-full text-sm border ${
                        on
                          ? 'bg-neutral-900 text-white border-neutral-900'
                          : 'bg-white text-neutral-800 border-neutral-300'
                      }`}
                    >
                      {option}
                    </button>
                  )
                })}
              </div>
            </div>
            <label className="block text-sm text-neutral-800">
              How are our events and activities for you?
              <select
                value={rating}
                onChange={(event) => setRating(event.target.value)}
                className="mt-1 w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm text-neutral-900 bg-white min-h-[44px]"
              >
                <option value="">Choose one</option>
                <option value="excellent">Excellent — keep going</option>
                <option value="good">Good — a few improvements</option>
                <option value="okay">Okay — needs clearer updates</option>
                <option value="new">I am still new here</option>
              </select>
            </label>
            <label className="block text-sm text-neutral-800">
              What should Passive Blessings do next?
              <textarea
                value={suggestion}
                onChange={(event) => setSuggestion(event.target.value)}
                rows={3}
                placeholder="Suggest an activity, event idea, or improvement…"
                className="mt-1 w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm text-neutral-900 bg-white"
              />
            </label>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="Email (optional, if we may follow up)"
              className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm text-neutral-900 bg-white min-h-[44px]"
              autoComplete="email"
            />
            {error ? <p className="text-sm text-red-700">{error}</p> : null}
            <button
              type="submit"
              disabled={status === 'saving'}
              className="w-full min-h-[44px] rounded-lg bg-neutral-900 text-white font-semibold disabled:opacity-60"
            >
              {status === 'saving' ? 'Sending…' : 'Send feedback'}
            </button>
          </form>
        )}
      </Shell>
    )
  }

  // Wednesday Thursday-distribution reminder
  return (
    <Shell title="Thursday distribution is tomorrow" eyebrow="Wednesday reminder" onClose={close}>
      <p className="text-sm text-neutral-700 mt-2 leading-relaxed">
        Every Thursday night our community feeds people for the sake of Allah. Have you registered for
        this week&apos;s distribution? Turn on Allow Push Notifications so we can remind you every
        Wednesday.
      </p>
      {status === 'done' ? (
        <div className="mt-4 space-y-3">
          {thursdayAnswer === 'yes' ? (
            <p className="text-sm font-medium text-neutral-900">
              Jazakallah khair — may Allah accept it from you. See you Thursday night.
            </p>
          ) : (
            <>
              <p className="text-sm font-medium text-neutral-900 leading-relaxed">
                There is great blessing in feeding people. Register now and be part of tomorrow night&apos;s
                distribution — every participant shares in that reward, insha&apos;Allah.
              </p>
              <Link
                href="/"
                onClick={close}
                className="inline-flex w-full items-center justify-center min-h-[44px] rounded-lg bg-neutral-900 text-white font-semibold"
              >
                Register for Thursday distribution
              </Link>
            </>
          )}
        </div>
      ) : (
        <div className="mt-4 grid gap-2">
          <button
            type="button"
            disabled={status === 'saving'}
            onClick={() => void submitWednesday('yes')}
            className="w-full min-h-[44px] rounded-lg bg-neutral-900 text-white font-semibold disabled:opacity-60"
          >
            Yes, I registered
          </button>
          <button
            type="button"
            disabled={status === 'saving'}
            onClick={() => void submitWednesday('no')}
            className="w-full min-h-[44px] rounded-lg border border-neutral-300 text-neutral-900 font-semibold disabled:opacity-60"
          >
            Not yet — allow push & remind me
          </button>
          <button
            type="button"
            disabled={status === 'saving'}
            onClick={() => void submitWednesday('unsure')}
            className="w-full min-h-[44px] rounded-lg text-neutral-700 text-sm font-medium disabled:opacity-60"
          >
            I&apos;m not sure
          </button>
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
        </div>
      )}
    </Shell>
  )
}

/** @deprecated Prefer CommunityEngagementPopup — kept name for older imports. */
export { CommunityEngagementPopup as NewsletterPopup }
