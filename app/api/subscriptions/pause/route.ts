import { NextRequest, NextResponse } from 'next/server'
import { FieldValue } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { verifyIdToken } from '@/lib/admin-access-server'
import { pauseSubscription } from '@/lib/stripe-utils'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Pause a recurring donation subscription owned by the signed-in member.
 */
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization') || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
    const uid = token ? await verifyIdToken(token) : null
    if (!uid) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => ({} as { subscriptionId?: string }))
    const subscriptionId = String(body.subscriptionId || '').trim()
    if (!subscriptionId) {
      return NextResponse.json({ error: 'Subscription ID required' }, { status: 400 })
    }

    const db = getAdminDb()
    let docRef = db.collection('subscriptions').doc(subscriptionId)
    let snap = await docRef.get()

    if (!snap.exists && subscriptionId.startsWith('sub_')) {
      const q = await db
        .collection('subscriptions')
        .where('stripeSubscriptionId', '==', subscriptionId)
        .limit(1)
        .get()
      if (!q.empty) {
        docRef = q.docs[0].ref
        snap = q.docs[0]
      }
    }

    if (!snap.exists) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })
    }

    const data = snap.data() || {}
    if (String(data.userId || '') !== uid) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const stripeId =
      String(data.stripeSubscriptionId || '').trim() ||
      (subscriptionId.startsWith('sub_') ? subscriptionId : '') ||
      (snap.id.startsWith('sub_') ? snap.id : '')

    if (!stripeId) {
      return NextResponse.json({ error: 'No Stripe subscription on this donation' }, { status: 400 })
    }

    await pauseSubscription(stripeId)

    await docRef.set(
      {
        status: 'paused',
        pausedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    )

    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('[v0] Error pausing subscription:', error)
    const message = error instanceof Error ? error.message : 'Failed to pause subscription'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
