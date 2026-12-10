'use client'

import React from 'react'
import Link from 'next/link'
import { useAuth } from '@/lib/auth-context'
import { db } from '@/lib/firebase'
import {
  doc,
  getDoc,
  updateDoc,
} from 'firebase/firestore'
import { Calendar, Heart, Briefcase, Clock, ArrowRight, Bell, X, Crown } from 'lucide-react'
import { MEMBERSHIP_PAYMENTS_ENABLED } from '@/lib/membership-launch'
import {
  DashboardPageShell,
  DashboardSkeleton,
  DashboardErrorState,
} from '@/components/dashboard-states'
import { getMemberApplications } from '@/lib/business-queries'
import {
  fetchMemberDonationTotal,
  parseFirestoreDate,
  subscribeToMemberNotifications,
  type MemberNotification,
} from '@/lib/member-dashboard'
import { getEventLocationLabel } from '@/lib/event-utils'
import { EventBannerThumb } from '@/components/events/event-banner-thumb'
import type { User } from '@/lib/types'

function formatMemberDate(value: unknown): string {
  const d = parseFirestoreDate(value)
  return d ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'short' }) : '—'
}

export default function DashboardPage() {
  const { user, firebaseUser, loading: authLoading } = useAuth()
  const [stats, setStats] = React.useState({
    upcomingEvents: 0,
    applications: 0,
    donations: 0,
    volunteerHours: 0,
  })
  const [upcomingEvents, setUpcomingEvents] = React.useState<Record<string, unknown>[]>([])
  const [applications, setApplications] = React.useState<Record<string, unknown>[]>([])
  const [notifications, setNotifications] = React.useState<MemberNotification[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [membershipLabel, setMembershipLabel] = React.useState<string>('View plans')

  React.useEffect(() => {
    if (authLoading) return
    if (!user?.id || !firebaseUser) {
      setLoading(false)
      return
    }

    let cancelled = false
    let unsubNotifications: (() => void) | undefined

    const load = async () => {
      setLoading(true)
      setError(null)

      try {
        await firebaseUser.getIdToken(true)
        if (cancelled) return

        const member = user as User
        const now = new Date()

        const [registeredResult, appsResult, donationTotal, profileResult] =
          await Promise.allSettled([
            fetch(`/api/user/events?userId=${encodeURIComponent(user.id)}`).then(async (res) => {
              const json = await res.json()
              if (!json.success) return { events: [] as Record<string, unknown>[], volunteerHours: 0 }
              const raw = json.data
              return {
                events: (Array.isArray(raw) ? raw : raw ? [raw] : []).filter(Boolean) as Record<
                  string,
                  unknown
                >[],
                volunteerHours: Number(json.volunteerHours) || 0,
              }
            }),
            getMemberApplications(user.id),
            fetchMemberDonationTotal(user.id),
            getDoc(doc(db, 'users', user.id)),
          ])

        if (cancelled) return

        const registeredPayload =
          registeredResult.status === 'fulfilled'
            ? registeredResult.value
            : { events: [] as Record<string, unknown>[], volunteerHours: 0 }
        const registeredEvents = registeredPayload.events

        const registeredUpcoming = registeredEvents
          .filter((e) => {
            const startDate = parseFirestoreDate(e.startDate)
            return startDate && startDate >= now
          })
          .sort((a, b) => {
            const ad = parseFirestoreDate(a.startDate)?.getTime() ?? 0
            const bd = parseFirestoreDate(b.startDate)?.getTime() ?? 0
            return ad - bd
          })

        const displayUpcoming = registeredUpcoming.slice(0, 3)

        const apps = appsResult.status === 'fulfilled' ? (appsResult.value ?? []).slice(0, 3) : []

        const profileHours = Math.max(
          profileResult.status === 'fulfilled' && profileResult.value?.exists()
            ? Number(profileResult.value.data()?.volunteeredHours) || 0
            : Number(member.volunteeredHours) || 0,
          registeredPayload.volunteerHours
        )

        if (profileResult.status === 'fulfilled' && profileResult.value?.exists()) {
          const profileData = profileResult.value.data()
          const planName = profileData?.membershipPlanName
          const tier = profileData?.membershipTier
          if (typeof planName === 'string' && planName.trim()) {
            setMembershipLabel(planName)
          } else if (typeof tier === 'string' && tier.trim() && tier !== 'standard') {
            setMembershipLabel(tier)
          } else {
            setMembershipLabel('View plans')
          }
        }

        setUpcomingEvents(displayUpcoming)
        setApplications(
          apps.map((a) => ({
            id: a.id,
            title: a.opportunityTitle,
            company: a.businessName,
            status: a.status,
            date: a.createdAt,
          }))
        )
        setStats({
          upcomingEvents: registeredUpcoming.length,
          applications: appsResult.status === 'fulfilled' ? appsResult.value.length : 0,
          donations: donationTotal.status === 'fulfilled' ? donationTotal.value : 0,
          volunteerHours: profileHours,
        })

        unsubNotifications = subscribeToMemberNotifications(
          user.id,
          (items) => {
            if (!cancelled) setNotifications(items)
          },
          (msg) => {
            console.warn('[v0] notifications unavailable:', msg)
          }
        )
      } catch (err) {
        console.error('[v0] Dashboard load error:', err)
        if (!cancelled) setError('Failed to load dashboard data.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
      unsubNotifications?.()
    }
  }, [authLoading, user?.id, firebaseUser])

  const dismissNotification = async (id: string) => {
    if (!user?.id) return
    try {
      await updateDoc(doc(db, 'users', user.id, 'notifications', id), { dismissed: true })
      setNotifications((prev) => prev.filter((n) => n.id !== id))
    } catch (err) {
      console.error('[v0] Dismiss notification error:', err)
    }
  }

  if (authLoading || loading) return <DashboardSkeleton />
  if (error) return <DashboardErrorState message={error} />

  const member = user as User | null
  const quickLinks = [
    { label: 'Main website', href: '/' },
    { label: 'Browse Jobs', href: '/dashboard/opportunities' },
    { label: 'Browse Marketplace', href: '/dashboard/marketplace' },
    { label: 'Volunteer', href: '/dashboard/volunteering' },
    { label: 'Make Donation', href: '/donate' },
    { label: 'View Certificates', href: '/dashboard/certificates' },
    { label: 'Learning Resources', href: '/dashboard/learning' },
    { label: 'Membership Plans', href: '/dashboard/membership' },
    { label: 'My Communities', href: '/dashboard/communities' },
    { label: 'Settings', href: '/dashboard/settings' },
  ].filter((link) => MEMBERSHIP_PAYMENTS_ENABLED || link.href !== '/dashboard/membership')

  return (
    <DashboardPageShell
      title="Dashboard"
      subtitle={`${member?.firstName ?? 'Member'} • Active member`}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 mb-8">
        {[
          { label: 'Upcoming Events', value: stats.upcomingEvents, icon: Calendar, href: '/dashboard/events' },
          { label: 'My Applications', value: stats.applications, icon: Briefcase, href: '/dashboard/opportunities' },
          { label: 'Total Donated', value: `AED ${stats.donations.toLocaleString()}`, icon: Heart, href: '/dashboard/donations' },
          { label: 'Volunteer Hours', value: stats.volunteerHours, icon: Clock, href: '/dashboard/volunteering' },
          { label: 'Membership', value: membershipLabel, icon: Crown, href: '/dashboard/membership' },
        ].map((card) => {
          const Icon = card.icon
          return (
            <Link
              key={card.label}
              href={card.href}
              className="block rounded-xl border border-neutral-200 dark:border-border bg-white dark:bg-card p-5 hover:shadow-md transition-shadow overflow-hidden min-w-0"
            >
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-muted-foreground">
                    {card.label}
                  </p>
                  <p
                    className="text-2xl font-bold text-neutral-900 dark:text-foreground mt-2 truncate"
                    title={String(card.value)}
                  >
                    {card.value}
                  </p>
                </div>
                <Icon className="w-5 h-5 text-neutral-400 dark:text-neutral-500 shrink-0" />
              </div>
            </Link>
          )
        })}
      </div>

      {notifications.length > 0 ? (
        <section className="mb-8">
          <div className="flex items-center gap-2 mb-4">
            <Bell className="w-5 h-5 text-neutral-700 dark:text-neutral-200" />
            <h2 className="text-xl font-bold text-neutral-900 dark:text-foreground">Notifications</h2>
          </div>
          <div className="space-y-2">
            {notifications.map((n) => {
              const href =
                typeof n.href === 'string' && n.href.startsWith('/') && !n.href.startsWith('//')
                  ? n.href
                  : ''
              const isPaymentReminder = /ticket|payment|paid/i.test(
                `${n.title || ''} ${n.message || ''} ${n.type || ''}`
              )
              const actionLabel = isPaymentReminder ? 'Pay now' : href ? 'Open' : ''
              return (
                <div
                  key={n.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-neutral-200 dark:border-border rounded-xl p-4 bg-white dark:bg-card"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-neutral-900 dark:text-foreground text-sm">
                      {n.title ?? 'Notification'}
                    </p>
                    <p className="text-sm text-neutral-500 dark:text-muted-foreground mt-1 break-words">
                      {n.message ?? n.body ?? ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    {href && actionLabel ? (
                      <Link
                        href={href}
                        className="pb-compact-btn inline-flex items-center justify-center h-7 min-h-0 px-3 rounded-md bg-black text-white text-xs font-semibold hover:bg-neutral-800"
                      >
                        {actionLabel}
                      </Link>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => dismissNotification(n.id)}
                      className="pb-ghost-btn inline-flex items-center justify-center h-7 min-h-0 min-w-7 px-2 rounded-md border border-neutral-300 text-neutral-700 text-xs font-semibold hover:bg-neutral-100"
                      aria-label="Dismiss"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden />
                      <span className="sr-only">Dismiss</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      <section className="mb-8">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-neutral-900 dark:text-foreground">Upcoming Events</h2>
          <Link href="/dashboard/events" className="text-sm font-medium text-neutral-600 dark:text-muted-foreground hover:text-black">
            View All Events
          </Link>
        </div>
        {upcomingEvents.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-muted-foreground border border-neutral-200 dark:border-border rounded-xl p-6 bg-white dark:bg-card">
            No upcoming registered events. Browse events to RSVP.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {upcomingEvents.map((event) => {
              const locationLabel = getEventLocationLabel(event as never)
              return (
                <div
                  key={String(event.id)}
                  className="border border-neutral-200 dark:border-border rounded-xl bg-white dark:bg-card min-w-0 overflow-hidden flex flex-col"
                >
                  <EventBannerThumb
                    event={event}
                    title={String(event.title ?? 'Event')}
                    size="md"
                    rounded="rounded-none"
                  />
                  <div className="p-4 flex flex-col flex-1 min-w-0">
                    <h3 className="font-semibold text-neutral-900 dark:text-foreground line-clamp-2 break-words">
                      {String(event.title ?? 'Event')}
                    </h3>
                    <p className="text-sm text-neutral-500 dark:text-muted-foreground mt-2 break-words">
                      {formatMemberDate(event.startDate)}
                      {locationLabel ? ` • ${locationLabel}` : ''}
                    </p>
                    <Link
                      href={`/events/${event.id}`}
                      className="inline-flex mt-3 !bg-black !text-white px-4 py-2 rounded-lg text-sm font-semibold self-start"
                    >
                      View
                    </Link>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="mb-8">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-neutral-900 dark:text-foreground">Recent Applications</h2>
          <Link href="/dashboard/opportunities" className="text-sm font-medium text-neutral-600 dark:text-muted-foreground hover:text-black">
            View All
          </Link>
        </div>
        {applications.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-muted-foreground border border-neutral-200 dark:border-border rounded-xl p-6 bg-white dark:bg-card">
            No job applications yet.
          </p>
        ) : (
          <div className="space-y-3">
            {applications.map((app) => (
              <div
                key={String(app.id)}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border border-neutral-200 dark:border-border rounded-xl p-4 bg-white dark:bg-card"
              >
                <div>
                  <p className="font-semibold text-neutral-900 dark:text-foreground">{String(app.title ?? 'Role')}</p>
                  <p className="text-sm text-neutral-500 dark:text-muted-foreground">{String(app.company ?? '')}</p>
                </div>
                <span className="text-xs font-semibold px-3 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 capitalize">
                  {String(app.status ?? 'submitted')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-xl font-bold text-neutral-900 dark:text-foreground mb-4">Quick Links</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {quickLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="flex items-center justify-between rounded-xl border border-neutral-200 dark:border-border bg-neutral-50 dark:bg-white/5 px-4 py-3 text-sm font-semibold text-neutral-900 dark:text-foreground hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              {link.label}
              <ArrowRight className="w-4 h-4" />
            </Link>
          ))}
        </div>
      </section>
    </DashboardPageShell>
  )
}
