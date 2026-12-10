import { NextRequest, NextResponse } from 'next/server'
import type { Firestore } from 'firebase-admin/firestore'
import { getAdminDb, FirebaseAdminConfigError } from '@/lib/firebase-admin'
import { sanitizeForFirestore } from '@/lib/firestore-utils'
import { ensureBusinessReferralCode } from '@/lib/referral-code-server'
import { auditAdminApiAction, tryResolveAdminUid } from '@/lib/audit-api-helper'
import type { AuditActionType } from '@/lib/audit-log-shared'
import { serializeFirestoreValue } from '@/lib/serialize-firestore'
import { paragraphs, sendBrandedEmail, sendBrandedEmailToUserSafe } from '@/lib/platform-email'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type BusinessAction =
  | 'approve'
  | 'verify'
  | 'suspend'
  | 'feature'
  | 'unfeature'
  | 'mark_sponsor'
  | 'unmark_sponsor'
  | 'delete'
  | 'set_referral_percent'

function asDate(value: unknown): Date | null {
  if (!value) return null
  if (value instanceof Date) return value
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    const maybe = value as { toDate?: () => Date }
    if (typeof maybe.toDate === 'function') return maybe.toDate()
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function mapBusinessDoc(id: string, data: Record<string, unknown>) {
  const isApproved = data.isApproved === true
  const created = asDate(data.createdAt)
  const updated = asDate(data.updatedAt)
  return {
    id,
    name: asString(data.name) || asString(data.businessName) || 'Untitled',
    businessName: asString(data.name) || asString(data.businessName) || 'Untitled',
    category: asString(data.category) || asString(data.businessType),
    description: asString(data.description),
    ownerName: asString(data.ownerName) || asString(data.memberName),
    ownerId: asString(data.ownerId) || asString(data.userId),
    ownerProfilePictureURL: '',
    email: asString(data.email),
    phone: asString(data.phone),
    location: asString(data.location),
    website: asString(data.website),
    logoURL: asString(data.logoURL) || asString(data.logo),
    bannerURL: asString(data.bannerURL) || asString(data.banner),
    services: serializeFirestoreValue(Array.isArray(data.services) ? data.services : []),
    productImages: serializeFirestoreValue(
      Array.isArray(data.productImages) ? data.productImages : []
    ),
    tradeLicenceURL: asString(data.tradeLicenceURL),
    communityBenefit: asString(data.communityBenefit),
    isApproved,
    isActive: data.isActive !== false,
    isVerified: data.isVerified === true,
    featured: data.featured === true,
    status: asString(data.status) || (isApproved ? 'approved' : 'pending_review'),
    isSponsor:
      data.isSponsor === true ||
      data.sponsor === true ||
      String(data.tier || '').toLowerCase() === 'sponsor' ||
      String(data.membership || '').toLowerCase() === 'sponsor' ||
      String(data.partnershipType || '').toLowerCase().includes('sponsor'),
    isVendor:
      data.isVendor === true ||
      data.vendor === true ||
      String(data.vendorStatus || '').toLowerCase() === 'approved' ||
      String(data.businessRole || '').toLowerCase() === 'vendor',
    referralCode: asString(data.referralCode) || null,
    referralContributionPercent:
      typeof data.referralContributionPercent === 'number'
        ? data.referralContributionPercent
        : null,
    createdAt: created ? created.toISOString() : null,
    updatedAt: updated ? updated.toISOString() : null,
  }
}

/**
 * Soft-deactivate related listings so deleted businesses don't leave live orphans
 * in the public directory. Docs are kept for audit; status flipped inactive.
 */
async function deactivateRelatedListings(db: Firestore, businessId: string) {
  const collections = ['offers', 'jobs', 'businessOffers', 'businessOpportunities'] as const
  let touched = 0

  for (const col of collections) {
    const snap = await db.collection(col).where('businessId', '==', businessId).get()
    if (snap.empty) continue
    const batch = db.batch()
    snap.docs.forEach((d) => {
      batch.set(
        d.ref,
        sanitizeForFirestore({
          status: col === 'jobs' || col === 'businessOpportunities' ? 'closed' : 'archived',
          isActive: false,
          updatedAt: new Date(),
          deactivatedReason: 'business_deleted',
        }),
        { merge: true }
      )
      touched += 1
    })
    await batch.commit()
  }

  return touched
}

function businessActionType(action: BusinessAction | 'update'): AuditActionType {
  if (action === 'delete') return 'delete'
  if (action === 'approve') return 'approve'
  if (action === 'suspend') return 'reject'
  return 'update'
}

async function auditBusinessMutation(
  request: NextRequest,
  adminUid: string | null,
  opts: {
    action: BusinessAction | 'update'
    businessId: string
    businessName: string
    details?: string
  }
) {
  if (!adminUid) return
  const actionType = businessActionType(opts.action)
  const verb =
    opts.action === 'set_referral_percent'
      ? 'Updated referral percent for'
      : opts.action === 'update'
        ? 'Updated'
        : `${opts.action}d`
  await auditAdminApiAction(request, adminUid, {
    actionType,
    action: `Business ${verb}: ${opts.businessName}`,
    entityType: 'business',
    entityId: opts.businessId,
    entityName: opts.businessName,
    status: 'success',
    details: opts.details || '',
  })
}

export async function GET(request: NextRequest) {
  try {
    const status = request.nextUrl.searchParams.get('status')
    const search = request.nextUrl.searchParams.get('search')
    const limit = parseInt(request.nextUrl.searchParams.get('limit') || '500', 10)

    const db = getAdminDb()
    const snapshot = await db.collection('businesses').limit(limit).get()

    let businesses = snapshot.docs.map((d) => mapBusinessDoc(d.id, d.data() as Record<string, unknown>))

    businesses.sort((a, b) => {
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0
      return bTime - aTime
    })

    if (status === 'pending') {
      businesses = businesses.filter((b) => !b.isApproved)
    } else if (status === 'approved') {
      businesses = businesses.filter((b) => b.isApproved && b.isActive)
    } else if (status === 'suspended') {
      businesses = businesses.filter((b) => !b.isActive)
    } else if (status === 'featured') {
      businesses = businesses.filter((b) => b.featured)
    } else if (status === 'sponsors') {
      businesses = businesses.filter((b) => b.isSponsor === true)
    } else if (status === 'vendors') {
      businesses = businesses.filter((b) => b.isVendor === true)
    }

    if (search) {
      const q = search.toLowerCase()
      businesses = businesses.filter(
        (b) =>
          b.name.toLowerCase().includes(q) ||
          b.category.toLowerCase().includes(q) ||
          b.ownerName.toLowerCase().includes(q) ||
          b.email.toLowerCase().includes(q) ||
          b.location.toLowerCase().includes(q)
      )
    }

    const ownerIds = [
      ...new Set(
        businesses
          .map((b) => b.ownerId)
          .filter((id): id is string => typeof id === 'string' && Boolean(id) && !id.includes('/'))
      ),
    ]
    if (ownerIds.length > 0) {
      const ownerSnaps = await db.getAll(
        ...ownerIds.map((id) => db.collection('users').doc(id))
      )
      const ownerPics = new Map<string, string>()
      ownerSnaps.forEach((snap) => {
        if (!snap.exists) return
        const d = snap.data() as Record<string, unknown>
        const pic =
          (typeof d.profilePictureURL === 'string' && d.profilePictureURL) ||
          (typeof d.avatarUrl === 'string' && d.avatarUrl) ||
          ''
        if (pic) ownerPics.set(snap.id, pic)
      })
      businesses = businesses.map((b) => ({
        ...b,
        ownerProfilePictureURL: b.ownerId ? ownerPics.get(b.ownerId) || '' : '',
      }))
    }

    return NextResponse.json({ success: true, data: businesses })
  } catch (error) {
    console.error('[v0] Businesses fetch error:', error)
    return NextResponse.json({ success: false, error: 'Failed to fetch businesses' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const adminUid = await tryResolveAdminUid(request)
    const body = await request.json()
    const { id, ...updateData } = body

    if (!id || typeof id !== 'string') {
      return NextResponse.json({ success: false, error: 'Missing business ID' }, { status: 400 })
    }

    const db = getAdminDb()
    const existingSnap = await db.collection('businesses').doc(id).get()
    const existingName =
      existingSnap.exists
        ? asString((existingSnap.data() as Record<string, unknown>).name) ||
          asString((existingSnap.data() as Record<string, unknown>).businessName) ||
          'Business'
        : 'Business'

    const payload = sanitizeForFirestore({
      ...updateData,
      updatedAt: new Date(),
    })

    await db.collection('businesses').doc(id).set(payload, { merge: true })
    const updated = await db.collection('businesses').doc(id).get()

    await auditBusinessMutation(request, adminUid, {
      action: 'update',
      businessId: id,
      businessName: existingName,
      details: 'Full business record update',
    })

    return NextResponse.json({
      success: true,
      message: 'Business updated',
      data: updated.exists ? mapBusinessDoc(updated.id, updated.data() as Record<string, unknown>) : null,
    })
  } catch (error) {
    console.error('[v0] Business update error:', error)
    return NextResponse.json({ success: false, error: 'Failed to update business' }, { status: 500 })
  }
}

function safeMapBusiness(id: string, data: Record<string, unknown> | undefined) {
  try {
    return mapBusinessDoc(id, data || {})
  } catch (error) {
    console.warn('[admin/businesses] mapBusinessDoc failed:', error)
    return {
      id,
      name: asString(data?.name) || asString(data?.businessName) || 'Business',
      businessName: asString(data?.name) || asString(data?.businessName) || 'Business',
      isApproved: data?.isApproved === true,
      isActive: data?.isActive !== false,
      isVerified: data?.isVerified === true,
      status: asString(data?.status) || 'pending_review',
    }
  }
}

function actionErrorMessage(error: unknown): string {
  if (error instanceof FirebaseAdminConfigError) {
    return 'Server Firebase Admin credentials are missing or invalid. Check EC2 env and restart.'
  }
  if (error instanceof Error && error.message) {
    const msg = error.message.slice(0, 240)
    // Surface actionable Firestore / index hints; keep the rest readable.
    if (/FAILED_PRECONDITION|requires an index|INVALID_ARGUMENT|PERMISSION_DENIED/i.test(msg)) {
      return msg
    }
    return `Failed to update business: ${msg}`
  }
  return 'Failed to update business'
}

export async function PATCH(request: NextRequest) {
  try {
    let adminUid: string | null = null
    try {
      adminUid = await tryResolveAdminUid(request)
    } catch (error) {
      if (error instanceof FirebaseAdminConfigError) throw error
      console.warn('[admin/businesses] admin uid resolve failed:', error)
    }
    if (!adminUid) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { id, action } = body as { id?: string; action?: BusinessAction }

    if (!id || !action) {
      return NextResponse.json({ success: false, error: 'id and action are required' }, { status: 400 })
    }

    const db = getAdminDb()
    const ref = db.collection('businesses').doc(id)
    const snap = await ref.get()

    if (!snap.exists) {
      return NextResponse.json({ success: false, error: 'Business not found' }, { status: 404 })
    }

    const existing = snap.data() as Record<string, unknown>
    const businessName =
      asString(existing.name) || asString(existing.businessName) || 'Business'
    const now = new Date()
    const ownerId =
      asString(existing.ownerId) || asString(existing.userId) || id

    if (action === 'delete') {
      const related = await deactivateRelatedListings(db, id)
      await ref.delete()
      await auditBusinessMutation(request, adminUid, {
        action: 'delete',
        businessId: id,
        businessName,
        details: `Soft-deactivated ${related} related listing(s)`,
      })
      return NextResponse.json({
        success: true,
        message: `Business deleted. Soft-deactivated ${related} related offer/job doc(s).`,
        relatedDeactivated: related,
      })
    }

    if (action === 'set_referral_percent') {
      const raw = body.referralContributionPercent
      const percent = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return NextResponse.json(
          { success: false, error: 'referralContributionPercent must be 0–100' },
          { status: 400 }
        )
      }
      await ref.set(
        sanitizeForFirestore({
          referralContributionPercent: percent,
          updatedAt: now,
        }),
        { merge: true }
      )
      const updated = await ref.get()
      await auditBusinessMutation(request, adminUid, {
        action: 'set_referral_percent',
        businessId: id,
        businessName,
        details: `Referral contribution set to ${percent}%`,
      })
      return NextResponse.json({
        success: true,
        message: 'Referral contribution percent updated',
        data: safeMapBusiness(updated.id, updated.data() as Record<string, unknown>),
      })
    }

    let patch: Record<string, unknown> = { updatedAt: now }

    switch (action) {
      case 'approve':
        patch = {
          isApproved: true,
          isActive: true,
          status: 'approved',
          approvedAt: now,
          updatedAt: now,
        }
        break
      case 'verify':
        patch = {
          isVerified: true,
          verifiedAt: now,
          updatedAt: now,
        }
        break
      case 'suspend':
        patch = {
          isActive: false,
          status: 'suspended',
          suspendedAt: now,
          updatedAt: now,
        }
        break
      case 'feature':
        patch = {
          featured: true,
          featuredAt: now,
          updatedAt: now,
        }
        break
      case 'unfeature':
        patch = {
          featured: false,
          updatedAt: now,
        }
        break
      case 'mark_sponsor':
        patch = {
          isSponsor: true,
          sponsorMarkedAt: now,
          updatedAt: now,
        }
        break
      case 'unmark_sponsor':
        patch = {
          isSponsor: false,
          updatedAt: now,
        }
        break
      default:
        return NextResponse.json({ success: false, error: 'Invalid action' }, { status: 400 })
    }

    await ref.set(sanitizeForFirestore(patch), { merge: true })

    // Keep the linked user profile in sync so member/business dashboards see approval.
    if (action === 'approve' || action === 'suspend' || action === 'verify') {
      try {
        const userPatch: Record<string, unknown> = { updatedAt: now }
        if (action === 'approve') {
          userPatch.businessStatus = 'approved'
          userPatch.businessApproved = true
          userPatch.isApproved = true
        } else if (action === 'suspend') {
          userPatch.businessStatus = 'suspended'
          userPatch.businessApproved = false
          userPatch.isActive = false
        } else if (action === 'verify') {
          userPatch.businessVerified = true
        }
        await db.collection('users').doc(ownerId).set(sanitizeForFirestore(userPatch), {
          merge: true,
        })
      } catch (error) {
        console.warn('[admin/businesses] owner profile sync failed:', error)
      }
    }

    // Referral code is best-effort — never block approval if generation fails.
    if (action === 'approve') {
      try {
        await ensureBusinessReferralCode(
          db,
          id,
          businessName,
          asString(existing.referralCode) || null
        )
      } catch (error) {
        console.warn('[admin/businesses] referral code ensure failed:', error)
      }
    }

    const updated = await ref.get()
    const updatedData = (updated.data() || {}) as Record<string, unknown>
    const bizEmail = asString(updatedData.email) || asString(updatedData.contactEmail)
    const site = (
      process.env.NEXT_PUBLIC_SITE_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      'https://www.passive-blessings.com'
    ).replace(/\/$/, '')

    if (action === 'approve' || action === 'suspend' || action === 'verify') {
      const emailCopy: Record<string, { subject: string; purpose: string; headline: string; body: string }> = {
        approve: {
          subject: `Business approved: ${businessName}`,
          purpose: 'Business account approval',
          headline: 'Business approved',
          body: `Your business “${businessName}” has been approved and is now active on Passive Blessings.`,
        },
        suspend: {
          subject: `Business suspended: ${businessName}`,
          purpose: 'Business account suspension notice',
          headline: 'Business suspended',
          body: `Your business “${businessName}” has been suspended. Please contact Passive Blessings support if you need help.`,
        },
        verify: {
          subject: `Business verified: ${businessName}`,
          purpose: 'Business verification confirmation',
          headline: 'Business verified',
          body: `Your business “${businessName}” has been verified on Passive Blessings.`,
        },
      }
      const copy = emailCopy[action]
      if (copy) {
        if (bizEmail.includes('@')) {
          void sendBrandedEmail({
            to: bizEmail,
            subject: copy.subject,
            purpose: copy.purpose,
            headline: copy.headline,
            bodyHtml: paragraphs('Assalamu alaikum,', copy.body),
            cta: { label: 'Open business dashboard', url: `${site}/business/dashboard` },
          }).catch((err) => console.warn('[admin/businesses] email failed:', err))
        } else {
          sendBrandedEmailToUserSafe({
            userId: ownerId,
            subject: copy.subject,
            purpose: copy.purpose,
            headline: copy.headline,
            bodyHtml: paragraphs('Assalamu alaikum,', copy.body),
            cta: { label: 'Open business dashboard', url: `${site}/business/dashboard` },
          })
        }
      }
    }

    await auditBusinessMutation(request, adminUid, {
      action,
      businessId: id,
      businessName,
    })

    const successVerb =
      action === 'approve'
        ? 'approved'
        : action === 'verify'
          ? 'verified'
          : action === 'suspend'
            ? 'suspended'
            : action === 'feature'
              ? 'featured'
              : action === 'unfeature'
                ? 'unfeatured'
                : action === 'mark_sponsor'
                  ? 'marked as sponsor'
                  : action === 'unmark_sponsor'
                    ? 'unmarked as sponsor'
                    : `${action}d`

    return NextResponse.json({
      success: true,
      message: `Business ${successVerb}`,
      data: safeMapBusiness(updated.id, updatedData),
    })
  } catch (error) {
    console.error('[v0] Business action error:', error)
    return NextResponse.json({ success: false, error: actionErrorMessage(error) }, { status: 500 })
  }
}
