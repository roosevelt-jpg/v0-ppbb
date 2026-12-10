import { NextRequest, NextResponse } from 'next/server'
import { requireAdminFromRequest, unauthorizedResponse } from '@/lib/admin-api-auth'
import { getAdminDb } from '@/lib/firebase-admin'
import { stopStripeMembershipBilling } from '@/lib/stripe-cancel-membership'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * Repair Stripe billing for members who already stopped renewal in-app
 * (or were marked cancelled) but whose Stripe subscription kept charging.
 *
 * Body: { email?, userId?, limit?, immediate? }
 * - With email/userId: repair that member
 * - Without: scan users with membershipAutoRenew=false + stripeSubscriptionId
 */
export async function POST(request: NextRequest) {
  const adminUid = await requireAdminFromRequest(request, { anyAdmin: true })
  if (!adminUid) return unauthorizedResponse()

  try {
    const body = await request.json().catch(() => ({}))
    const email = String(body.email || '').trim().toLowerCase()
    const userId = String(body.userId || '').trim()
    const limit = Math.min(100, Math.max(1, Number(body.limit) || 25))
    const immediate = body.immediate === true
    const db = getAdminDb()

    const targets: Array<{ id: string; email?: string }> = []

    if (userId) {
      const snap = await db.collection('users').doc(userId).get()
      if (!snap.exists) {
        return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
      }
      targets.push({ id: snap.id, email: String(snap.data()?.email || '') })
    } else if (email) {
      const q = await db.collection('users').where('email', '==', email).limit(1).get()
      if (q.empty) {
        const q2 = await db.collection('users').where('email', '==', String(body.email || '').trim()).limit(1).get()
        if (q2.empty) {
          return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
        }
        targets.push({ id: q2.docs[0].id, email: String(q2.docs[0].data()?.email || '') })
      } else {
        targets.push({ id: q.docs[0].id, email: String(q.docs[0].data()?.email || '') })
      }
    } else {
      const snap = await db
        .collection('users')
        .where('membershipAutoRenew', '==', false)
        .limit(limit)
        .get()
      for (const d of snap.docs) {
        const stripeSub = String(d.data()?.stripeSubscriptionId || '').trim()
        const customer = String(d.data()?.stripeCustomerId || '').trim()
        if (!stripeSub && !customer) continue
        targets.push({ id: d.id, email: String(d.data()?.email || '') })
      }
    }

    const results: Array<Record<string, unknown>> = []
    for (const target of targets) {
      try {
        const out = await stopStripeMembershipBilling({
          userId: target.id,
          stopRenewalOnly: !immediate,
        })
        results.push({
          userId: target.id,
          email: target.email,
          success: true,
          stoppedIds: out.stoppedIds,
        })
      } catch (err) {
        results.push({
          userId: target.id,
          email: target.email,
          success: false,
          error: err instanceof Error ? err.message : 'Failed',
        })
      }
    }

    return NextResponse.json({
      success: true,
      repaired: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    })
  } catch (error) {
    console.error('[admin/repair-cancelled-billing]', error)
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Repair failed' },
      { status: 500 }
    )
  }
}
