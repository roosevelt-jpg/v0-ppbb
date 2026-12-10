'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore'
import { Crown } from 'lucide-react'
import { useAuth } from '@/lib/auth-context'
import { db } from '@/lib/firebase'
import { Card } from '@/components/ui/card'
import { getMemberAssignedPlan, getPlanIncludedItems } from '@/lib/pricing-utils'
import type { PricingPlan } from '@/lib/pricing-types'
import { MEMBERSHIP_PAYMENTS_ENABLED } from '@/lib/membership-launch'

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
  const d = new Date(value as string)
  return Number.isNaN(d.getTime()) ? null : d
}

function formatInvoiceAmount(inv: Record<string, unknown>): string {
  if (inv.amount == null) return String(inv.status || 'paid')
  const amount = Number(inv.amount)
  const currency = String(inv.currency || 'AED').toUpperCase()
  // The Stripe webhook always divides Stripe's cent amounts down to major
  // units before writing (see app/api/webhooks/stripe/route.ts), for both
  // paid and failed invoices — so `amount` here is already correct as-is.
  return `${currency} ${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
}

type Props = {
  /** Link to full plans / checkout page */
  manageHref?: string
  className?: string
}

/**
 * Shared membership subscription summary: renewal date, months remaining,
 * invoices, and stop automatic renewal.
 */
export function MembershipSubscriptionOverview({
  manageHref = '/dashboard/membership',
  className = '',
}: Props) {
  const { user } = useAuth()
  const [profile, setProfile] = useState<Record<string, unknown> | null>(null)
  const [plans, setPlans] = useState<PricingPlan[]>([])
  const [subscription, setSubscription] = useState<Record<string, unknown> | null>(null)
  const [invoices, setInvoices] = useState<Array<Record<string, unknown>>>([])
  const [cancelling, setCancelling] = useState(false)
  const [cancelDone, setCancelDone] = useState(false)
  const [resuming, setResuming] = useState(false)

  useEffect(() => {
    if (!user?.id) return
    const unsub = onSnapshot(
      doc(db, 'users', user.id),
      (snap) => {
        if (snap.exists()) setProfile(snap.data())
      },
      () => {}
    )
    return () => unsub()
  }, [user?.id])

  const reloadInvoices = useCallback(async (subscriptionId: string | null) => {
    if (!subscriptionId) {
      setInvoices([])
      return
    }
    try {
      const { getDocs: getDocsFn } = await import('firebase/firestore')
      const charges = await getDocsFn(collection(db, 'subscriptions', subscriptionId, 'charges'))
      setInvoices(
        charges.docs
          .map((c) => ({ id: c.id, ...c.data() } as Record<string, unknown> & { id: string }))
          .sort((a, b) => {
            const aD = toDate(a.paidAt || a.createdAt)?.getTime() || 0
            const bD = toDate(b.paidAt || b.createdAt)?.getTime() || 0
            return bD - aD
          })
          .slice(0, 12)
      )
    } catch {
      setInvoices([])
    }
  }, [])

  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'pricingPlans'), where('active', '==', true)),
      (snapshot) => {
        setPlans(
          (snapshot?.docs?.map((d) => ({ id: d.id, ...d.data() } as PricingPlan)) ?? []).sort(
            (a, b) => (a.order ?? 0) - (b.order ?? 0)
          )
        )
      },
      () => setPlans([])
    )
    return () => unsub()
  }, [])

  useEffect(() => {
    if (!user?.id) return
    const unsub = onSnapshot(
      query(collection(db, 'subscriptions'), where('userId', '==', user.id)),
      async (snap) => {
        type SubRow = Record<string, unknown> & { id: string }
        const docs: SubRow[] = snap.docs
          .map((d): SubRow => ({ id: d.id, ...d.data() }))
          .filter((s) => {
            const status = String(s.status || '')
            return status !== 'cancelled' || s.cancelAtPeriodEnd === true
          })
          .sort((a, b) => {
            const aT = (a.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() || 0
            const bT = (b.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() || 0
            return bT - aT
          })
        const active =
          docs.find((s) => String(s.status) === 'active' || s.cancelAtPeriodEnd) || docs[0] || null
        setSubscription(active)
        if (active?.cancelAtPeriodEnd) setCancelDone(true)
        await reloadInvoices(active?.id ? String(active.id) : null)
      },
      () => {
        setSubscription(null)
        setInvoices([])
      }
    )
    return () => unsub()
  }, [user?.id, reloadInvoices])

  const memberRecord = {
    ...(profile ?? {}),
    id: user?.id,
    membershipTier: profile?.membershipTier ?? user?.membershipTier,
    membershipPlanId: profile?.membershipPlanId,
    membershipPlanName: profile?.membershipPlanName,
  }
  const assignedPlan = getMemberAssignedPlan(memberRecord, plans)
  const activePlanName =
    assignedPlan?.name ||
    (typeof profile?.membershipPlanName === 'string' ? profile.membershipPlanName : null) ||
    (typeof memberRecord.membershipTier === 'string' && memberRecord.membershipTier !== 'standard'
      ? String(memberRecord.membershipTier)
      : null)

  const renewFromProfile = toDate(profile?.membershipRenewDate)
  const renewFromSub = toDate(
    subscription?.nextBillingDate || subscription?.currentPeriodEnd || subscription?.renewsAt
  )
  const renewDateObj = renewFromProfile || renewFromSub
  const isLifetime =
    profile?.membershipLifetimeForever === true ||
    subscription?.lifetime === true ||
    String(subscription?.interval || '') === 'lifetime' ||
    (renewDateObj != null && renewDateObj.getFullYear() >= 9999)
  const renewDate = isLifetime
    ? 'Lifetime'
    : renewDateObj
      ? renewDateObj.toLocaleDateString(undefined, { dateStyle: 'medium' })
      : '—'
  const daysRemaining =
    isLifetime || renewDateObj == null
      ? null
      : Math.max(0, Math.ceil((renewDateObj.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
  const remainingLabel =
    daysRemaining == null
      ? null
      : daysRemaining < 45
        ? `~${daysRemaining} day${daysRemaining === 1 ? '' : 's'} remaining`
        : (() => {
            const months = Math.floor(daysRemaining / 30.44)
            return `~${months} month${months === 1 ? '' : 's'} remaining`
          })()

  const isPromoSub = String(subscription?.gateway || '') === 'promo'
  const renewalStopped =
    cancelDone ||
    profile?.membershipAutoRenew === false ||
    Boolean(subscription?.cancelAtPeriodEnd) ||
    String(subscription?.status || '') === 'cancel_at_period_end'

  const stripeBillingId =
    String(subscription?.stripeSubscriptionId || '') ||
    String(profile?.stripeSubscriptionId || '')
  const hasStripeBilling = Boolean(
    stripeBillingId || String(profile?.stripeCustomerId || '').trim()
  )
  const hasBillableSub =
    Boolean(subscription) ||
    Boolean(String(profile?.stripeSubscriptionId || '').trim()) ||
    Boolean(String(profile?.stripeCustomerId || '').trim())
  // Promo Firestore rows used to hide Stop renewal even when Stripe was still billing.
  const canStopRenewal = hasBillableSub && (!isPromoSub || hasStripeBilling)

  const handleResumeRenewal = async () => {
    setResuming(true)
    try {
      const { auth } = await import('@/lib/firebase')
      const token = await auth.currentUser?.getIdToken(true)
      if (!token) throw new Error('Please sign in again.')
      const res = await fetch('/api/subscriptions/resume', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      })
      const json = await res.json().catch(() => ({}))
      if (json.needsCheckout) {
        window.location.href = manageHref
        return
      }
      if (!res.ok || json.error) throw new Error(json.error || 'Could not turn renewal back on')
      setCancelDone(false)
      if (typeof window !== 'undefined') window.location.reload()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not turn renewal back on')
    } finally {
      setResuming(false)
    }
  }

  const handleCancelRenewal = async () => {
    const subDocId = String(subscription?.id || '') || stripeBillingId
    if (!subDocId && !stripeBillingId && !hasStripeBilling) {
      alert('No active subscription found to stop renewal.')
      return
    }
    if (
      !confirm(
        'Stop automatic renewal? You keep access until the current period ends, and your card will not be charged again (including after any discounted months).'
      )
    ) {
      return
    }
    setCancelling(true)
    try {
      const { auth } = await import('@/lib/firebase')
      const token = await auth.currentUser?.getIdToken(true)
      if (!token) throw new Error('Please sign in again to stop renewal.')
      const res = await fetch('/api/subscriptions/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subscriptionId: subDocId || null,
          stripeSubscriptionId: stripeBillingId || null,
          stopRenewalOnly: true,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || json.error) throw new Error(json.error || 'Cancel failed')
      setCancelDone(true)
      alert(
        'Renewal cancelled. You retain access until the end of the current period, and no further charges will be taken.'
      )
      if (typeof window !== 'undefined') window.location.reload()
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not stop renewal')
    } finally {
      setCancelling(false)
    }
  }

  if (!user) return null

  // Paid checkout is paused platform-wide, but early trial/promo Stripe
  // subscriptions can still auto-debit. Always expose Stop renewal when a
  // Stripe customer/sub is on file so cancelled members can stop charges.
  if (!MEMBERSHIP_PAYMENTS_ENABLED && !hasStripeBilling) {
    return (
      <Card className={`p-5 border border-[#e4e1da] bg-white space-y-2 ${className}`}>
        <div className="flex items-start gap-3">
          <Crown className="w-7 h-7 text-neutral-900 shrink-0" />
          <div>
            <h3 className="font-semibold text-neutral-900">
              {activePlanName ? `${activePlanName} plan` : 'Free membership'}
            </h3>
            <p className="text-sm text-neutral-600 mt-1">
              Access: <span className="font-medium text-neutral-900">Lifetime (no renewal)</span>
            </p>
            <p className="text-sm text-neutral-500 mt-1">
              Membership is free for now. No card, invoices, or plan change.
            </p>
          </div>
        </div>
      </Card>
    )
  }

  if (!activePlanName && !subscription && invoices.length === 0) {
    return (
      <Card className={`p-5 border border-[#e4e1da] bg-white space-y-3 ${className}`}>
        <div className="flex items-start gap-3">
          <Crown className="w-6 h-6 text-neutral-900 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-semibold text-neutral-900">Membership subscription</h3>
            <p className="text-sm text-neutral-600 mt-1">
              No paid membership on file yet. Choose a plan to see renewal dates, invoices, and
              renewal controls here.
            </p>
          </div>
        </div>
        <Link
          href={manageHref}
          className="inline-flex items-center justify-center min-h-[44px] px-4 bg-black text-white rounded-lg text-sm font-semibold hover:bg-neutral-800"
        >
          View membership plans
        </Link>
      </Card>
    )
  }

  return (
    <div className={`space-y-4 ${className}`}>
      <Card className="p-5 border border-[#e4e1da] bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <Crown className="w-7 h-7 text-neutral-900 shrink-0" />
            <div>
              <h3 className="font-semibold text-neutral-900">
                {activePlanName ? `${activePlanName} plan` : 'Membership'}
              </h3>
              <p className="text-sm text-neutral-600 mt-1">
                {isLifetime ? (
                  <>
                    Access:{' '}
                    <span className="font-medium text-neutral-900">Lifetime (no renewal)</span>
                  </>
                ) : (
                  <>
                    {renewalStopped ? 'Access until' : 'Renews on'}{' '}
                    <span className="font-medium text-neutral-900">{renewDate}</span>
                  </>
                )}
              </p>
              {remainingLabel ? (
                <p className="text-sm text-neutral-500 mt-0.5">{remainingLabel}</p>
              ) : null}
              {assignedPlan ? (
                <ul className="mt-3 space-y-1 text-sm text-neutral-600">
                  {getPlanIncludedItems(assignedPlan)
                    .slice(0, 6)
                    .map((item) => (
                      <li key={item} className="flex gap-2">
                        <span className="text-neutral-400">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                </ul>
              ) : null}
              {renewalStopped && !isLifetime ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1 mt-2 inline-block">
                  Automatic renewal is off
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
            {renewalStopped && !isLifetime && MEMBERSHIP_PAYMENTS_ENABLED && !isPromoSub ? (
              <button
                type="button"
                disabled={resuming}
                onClick={() => void handleResumeRenewal()}
                className="inline-flex items-center justify-center min-h-[44px] px-4 bg-black text-white rounded-lg text-sm font-semibold hover:bg-neutral-800 disabled:opacity-60"
              >
                {resuming ? 'Turning renewal on…' : 'Join again'}
              </button>
            ) : null}
            {MEMBERSHIP_PAYMENTS_ENABLED ? (
              <Link
                href={manageHref}
                className="inline-flex items-center justify-center min-h-[44px] px-4 border border-neutral-300 rounded-lg text-sm font-semibold text-neutral-900 bg-white hover:bg-neutral-50"
              >
                Change plan
              </Link>
            ) : null}
            <button
              type="button"
              disabled={cancelling || !canStopRenewal || renewalStopped || isLifetime}
              onClick={() => void handleCancelRenewal()}
              className="pb-outline-btn min-h-[44px] px-4 border border-neutral-300 text-neutral-900 bg-neutral-100 rounded-lg text-sm font-semibold hover:bg-neutral-200 disabled:opacity-100 disabled:bg-neutral-200 disabled:text-neutral-800"
            >
              {isLifetime
                ? 'Lifetime access'
                : cancelling
                  ? 'Stopping…'
                  : renewalStopped
                    ? 'Renewal stopped'
                    : 'Stop renewal'}
            </button>
          </div>
        </div>
      </Card>

      <Card className="p-5 border border-[#e4e1da] bg-white">
        <h3 className="font-semibold text-neutral-900 mb-3">Invoices</h3>
        {invoices.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-neutral-500">
              Invoices appear after Stripe confirms payment (usually within a minute). Refresh
              shortly.
            </p>
            <button
              type="button"
              onClick={() =>
                void reloadInvoices(subscription?.id ? String(subscription.id) : null)
              }
              className="min-h-[40px] px-4 border border-neutral-300 rounded-lg text-sm font-semibold hover:bg-neutral-50"
            >
              Refresh
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-neutral-200 text-sm">
            {invoices.map((inv) => {
              const when = toDate(inv.paidAt || inv.createdAt)
              return (
                <li key={String(inv.id)} className="py-2.5 flex justify-between gap-3">
                  <span className="text-neutral-700 min-w-0">
                    <span className="font-medium text-neutral-900">
                      {String(inv.description || inv.stripeInvoiceId || inv.invoiceId || 'Invoice')}
                    </span>
                    {when ? ` · ${when.toLocaleDateString()}` : ''}
                    {inv.status ? (
                      <span className="ml-2 text-xs uppercase tracking-wide text-neutral-500">
                        {String(inv.status)}
                      </span>
                    ) : null}
                  </span>
                  <span className="font-medium shrink-0">{formatInvoiceAmount(inv)}</span>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )
}
