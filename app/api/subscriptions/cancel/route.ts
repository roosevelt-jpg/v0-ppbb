import { NextRequest, NextResponse } from 'next/server'
import { verifyIdToken } from '@/lib/admin-access-server'
import { notifyMembershipCancelled } from '@/lib/member-notifications'
import { stopStripeMembershipBilling } from '@/lib/stripe-cancel-membership'
import { getAdminDb } from '@/lib/firebase-admin'

/**
 * Stop subscription renewal (cancel at period end) or cancel immediately.
 * Body: { subscriptionId?, stripeSubscriptionId?, stopRenewalOnly? }
 * Auth required — only the owning member may cancel.
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization') || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
    const uid = token ? await verifyIdToken(token) : null
    if (!uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({}))
    const subscriptionId = String(body.subscriptionId || '').trim()
    const stripeSubscriptionId = String(body.stripeSubscriptionId || '').trim()
    const stopRenewalOnly = body.stopRenewalOnly !== false

    const result = await stopStripeMembershipBilling({
      userId: uid,
      subscriptionId: subscriptionId || undefined,
      stripeSubscriptionId: stripeSubscriptionId || undefined,
      stopRenewalOnly,
    })

    if (stopRenewalOnly) {
      const userSnap = await getAdminDb().collection('users').doc(uid).get()
      notifyMembershipCancelled({
        userId: uid,
        planName: String(userSnap.data()?.membershipPlanName || ''),
        endsAt: null,
      })
    }

    return NextResponse.json({
      success: true,
      stopRenewalOnly: result.stopRenewalOnly,
      stoppedIds: result.stoppedIds,
    })
  } catch (error: unknown) {
    console.error('[v0] Error cancelling subscription:', error)
    const status =
      error && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: number }).status) || 500
        : 500
    const message = error instanceof Error ? error.message : 'Cancel failed'
    return NextResponse.json({ error: message }, { status })
  }
}
