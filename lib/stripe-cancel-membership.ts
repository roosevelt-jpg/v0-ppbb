import type Stripe from 'stripe'
import { FieldValue } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { getStripeClient } from '@/lib/get-stripe-client'

async function listAllCustomerSubscriptions(
  stripe: Stripe,
  customerId: string
): Promise<Stripe.Subscription[]> {
  const out: Stripe.Subscription[] = []
  let startingAfter: string | undefined
  for (let page = 0; page < 10; page++) {
    const listed = await stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    })
    out.push(...listed.data)
    if (!listed.has_more || listed.data.length === 0) break
    startingAfter = listed.data[listed.data.length - 1]?.id
  }
  return out
}

async function voidOpenInvoices(stripe: Stripe, subscriptionId: string) {
  for (const status of ['open', 'draft'] as const) {
    try {
      const invoices = await stripe.invoices.list({
        subscription: subscriptionId,
        status,
        limit: 20,
      })
      for (const invoice of invoices.data) {
        try {
          if (status === 'draft') {
            await stripe.invoices.del(invoice.id)
          } else {
            await stripe.invoices.voidInvoice(invoice.id)
          }
        } catch (err) {
          console.warn('[stripe-cancel] void invoice failed', invoice.id, err)
        }
      }
    } catch (err) {
      console.warn('[stripe-cancel] list invoices failed', subscriptionId, status, err)
    }
  }
}

function isBillableStatus(status: string) {
  return ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(status)
}

/**
 * Stop Stripe membership billing for a user.
 * - stopRenewalOnly: cancel_at_period_end on every live membership sub + void open invoices
 * - immediate: cancel every live membership sub now
 */
export async function stopStripeMembershipBilling(opts: {
  userId: string
  stopRenewalOnly?: boolean
  subscriptionId?: string
  stripeSubscriptionId?: string
}): Promise<{
  stoppedIds: string[]
  stopRenewalOnly: boolean
}> {
  const stopRenewalOnly = opts.stopRenewalOnly !== false
  const db = getAdminDb()
  const userRef = db.collection('users').doc(opts.userId)
  const userSnap = await userRef.get()
  const user = userSnap.data() || {}

  let docRef = opts.subscriptionId ? db.collection('subscriptions').doc(opts.subscriptionId) : null
  let snap = docRef ? await docRef.get() : null

  if (!snap?.exists && opts.stripeSubscriptionId) {
    const q = await db
      .collection('subscriptions')
      .where('stripeSubscriptionId', '==', opts.stripeSubscriptionId)
      .limit(1)
      .get()
    if (!q.empty) {
      docRef = q.docs[0].ref
      snap = q.docs[0]
    }
  }

  if (!snap?.exists) {
    const byUser = await db.collection('subscriptions').where('userId', '==', opts.userId).limit(20).get()
    const live = byUser.docs.find((d) => {
      const st = String(d.data().status || '')
      return st === 'active' || st === 'trialing' || d.data().cancelAtPeriodEnd === true
    })
    if (live) {
      docRef = live.ref
      snap = live
    }
  }

  const data = snap?.exists ? snap.data() : null
  if (data && String(data.userId || '') && String(data.userId) !== opts.userId) {
    throw Object.assign(new Error('Forbidden'), { status: 403 })
  }

  const stripeId =
    String(opts.stripeSubscriptionId || '').trim() ||
    String(data?.stripeSubscriptionId || '').trim() ||
    String(user.stripeSubscriptionId || '').trim() ||
    (String(opts.subscriptionId || '').startsWith('sub_') ? String(opts.subscriptionId) : '')

  const customerId = String(data?.stripeCustomerId || user.stripeCustomerId || '').trim()

  if (!stripeId && !customerId && !docRef) {
    throw Object.assign(new Error('No active subscription found'), { status: 404 })
  }

  const stoppedIds: string[] = []

  if (stripeId || customerId) {
    const stripe = await getStripeClient()
    const ids = new Set<string>()
    if (stripeId) ids.add(stripeId)

    if (customerId) {
      const listed = await listAllCustomerSubscriptions(stripe, customerId)
      for (const sub of listed) {
        if (!isBillableStatus(sub.status)) continue
        const type = String(sub.metadata?.type || '')
        // Prefer membership/donation metadata; if missing, still stop billable subs
        // on this customer so orphan trial/promo subs cannot keep charging.
        if (!type || type === 'membership' || type === 'donation' || type === 'subscription') {
          ids.add(sub.id)
        }
      }
    }

    if (ids.size === 0 && stripeId) ids.add(stripeId)

    for (const id of ids) {
      const current = await stripe.subscriptions.retrieve(id)
      if (current.status === 'canceled' || current.status === 'incomplete_expired') continue

      let updated: Stripe.Subscription
      // Incomplete / abandoned card setups should die immediately — period-end
      // cancel leaves them able to finalize and charge.
      const forceImmediate =
        !stopRenewalOnly ||
        current.status === 'incomplete' ||
        current.status === 'incomplete_expired' ||
        current.status === 'unpaid'
      if (!forceImmediate) {
        updated = current.cancel_at_period_end
          ? current
          : await stripe.subscriptions.update(id, { cancel_at_period_end: true })
        if (!updated.cancel_at_period_end) {
          throw Object.assign(
            new Error('Stripe did not stop renewal. Your card was not changed. Try again.'),
            { status: 502 }
          )
        }
      } else {
        updated = await stripe.subscriptions.cancel(id)
      }

      await voidOpenInvoices(stripe, id)
      stoppedIds.push(id)

      await db.collection('subscriptions').doc(id).set(
        {
          userId: opts.userId,
          stripeSubscriptionId: id,
          stripeCustomerId:
            typeof updated.customer === 'string' ? updated.customer : customerId || null,
          gateway: 'stripe',
          cancelAtPeriodEnd: stopRenewalOnly,
          status: stopRenewalOnly ? updated.status || 'active' : 'cancelled',
          ...(stopRenewalOnly ? {} : { cancelledAt: FieldValue.serverTimestamp() }),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      )
    }
  } else if (docRef && snap?.exists) {
    // Firestore-only promo row with no Stripe ids — mark cancelled locally.
    await docRef.update(
      stopRenewalOnly
        ? {
            cancelAtPeriodEnd: true,
            updatedAt: FieldValue.serverTimestamp(),
          }
        : {
            status: 'cancelled',
            cancelAtPeriodEnd: false,
            cancelledAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          }
    )
  }

  if (docRef && snap?.exists && stoppedIds.length > 0) {
    await docRef.set(
      stopRenewalOnly
        ? {
            cancelAtPeriodEnd: true,
            updatedAt: FieldValue.serverTimestamp(),
          }
        : {
            status: 'cancelled',
            cancelAtPeriodEnd: false,
            cancelledAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
      { merge: true }
    )
  }

  await userRef.set(
    {
      membershipAutoRenew: false,
      ...(stopRenewalOnly ? {} : { membershipStatus: 'cancelled' }),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  )

  return { stoppedIds, stopRenewalOnly }
}
