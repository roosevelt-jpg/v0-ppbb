import { NextRequest, NextResponse } from 'next/server'
import { FieldValue } from 'firebase-admin/firestore'
import { getAdminDb } from '@/lib/firebase-admin'
import { requireAdminFromRequest, unauthorizedResponse } from '@/lib/admin-api-auth'
import { serializeFirestoreDoc } from '@/lib/serialize-firestore'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MODERATION_CONFIG_PATH = 'platformConfig/moderation'

function isCommunityGroupPath(path: string, leaf: 'posts' | 'messages') {
  // communities/{id}/groups/{id}/posts|messages/{id}
  const parts = path.split('/')
  return (
    parts.length === 6 &&
    parts[0] === 'communities' &&
    parts[2] === 'groups' &&
    parts[4] === leaf
  )
}

async function loadFlaggedPosts() {
  const db = getAdminDb()
  const items: Record<string, unknown>[] = []
  try {
    const snap = await db.collectionGroup('posts').where('flagged', '==', true).limit(100).get()
    for (const d of snap.docs) {
      if (!isCommunityGroupPath(d.ref.path, 'posts')) continue
      const data = d.data() as Record<string, unknown>
      const parts = d.ref.path.split('/')
      items.push(
        serializeFirestoreDoc(d.id, {
          ...data,
          path: d.ref.path,
          communityId: parts[1],
          groupId: parts[3],
          text: String(data.text || data.content || data.body || ''),
          authorName: String(data.authorName || data.senderName || 'Unknown'),
        }) as Record<string, unknown>
      )
    }
  } catch (error) {
    console.warn('[admin/moderation] flagged posts query failed:', error)
  }
  return items
}

async function loadFlaggedMessages() {
  const db = getAdminDb()
  const byKey = new Map<string, Record<string, unknown>>()

  // Legacy/top-level community-messages used by /api/community-messages
  try {
    const snap = await db.collection('community-messages').where('isFlagged', '==', true).limit(100).get()
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>
      byKey.set(
        `legacy:${d.id}`,
        serializeFirestoreDoc(d.id, {
          ...data,
          path: d.ref.path,
          source: 'community-messages',
          content: String(data.content || data.text || ''),
          authorName: String(data.authorName || 'Unknown'),
          moderationStatus: String(data.moderationStatus || 'pending'),
        }) as Record<string, unknown>
      )
    }
  } catch (error) {
    console.warn('[admin/moderation] community-messages query failed:', error)
  }

  // Nested group chat messages
  try {
    const snap = await db.collectionGroup('messages').where('isFlagged', '==', true).limit(100).get()
    for (const d of snap.docs) {
      if (!isCommunityGroupPath(d.ref.path, 'messages')) continue
      const data = d.data() as Record<string, unknown>
      const parts = d.ref.path.split('/')
      byKey.set(
        d.ref.path,
        serializeFirestoreDoc(d.id, {
          ...data,
          path: d.ref.path,
          source: 'group-messages',
          communityId: parts[1],
          groupId: parts[3],
          content: String(data.content || data.text || data.message || ''),
          authorName: String(data.authorName || data.senderName || 'Unknown'),
          moderationStatus: String(data.moderationStatus || 'pending'),
        }) as Record<string, unknown>
      )
    }
  } catch (error) {
    console.warn('[admin/moderation] nested messages query failed:', error)
  }

  return Array.from(byKey.values())
}

async function loadBannedWords() {
  const db = getAdminDb()
  const snap = await db.doc(MODERATION_CONFIG_PATH).get()
  const words = snap.exists ? snap.data()?.bannedWords : null
  return Array.isArray(words) ? words.map((w) => String(w)) : []
}

export async function GET(request: NextRequest) {
  try {
    const uid = await requireAdminFromRequest(request, { anyAdmin: true })
    if (!uid) return unauthorizedResponse()

    const type = request.nextUrl.searchParams.get('type') || 'all'

    if (type === 'banned-words') {
      const bannedWords = await loadBannedWords()
      return NextResponse.json({ success: true, bannedWords })
    }

    if (type === 'posts') {
      const posts = await loadFlaggedPosts()
      return NextResponse.json({ success: true, posts })
    }

    if (type === 'messages') {
      const messages = await loadFlaggedMessages()
      return NextResponse.json({ success: true, messages })
    }

    const [posts, messages, bannedWords] = await Promise.all([
      loadFlaggedPosts(),
      loadFlaggedMessages(),
      loadBannedWords(),
    ])

    return NextResponse.json({ success: true, posts, messages, bannedWords })
  } catch (error) {
    console.error('[admin/moderation] GET failed:', error)
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to load moderation data' },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  try {
    const uid = await requireAdminFromRequest(request, { anyAdmin: true })
    if (!uid) return unauthorizedResponse()

    const body = await request.json().catch(() => ({}))
    const action = String(body.action || '').trim()
    const db = getAdminDb()

    if (action === 'delete-post') {
      const path = String(body.path || '').trim()
      if (!path || !isCommunityGroupPath(path, 'posts')) {
        return NextResponse.json({ success: false, error: 'Valid post path required' }, { status: 400 })
      }
      await db.doc(path).set(
        {
          deleted: true,
          flagged: false,
          deletedAt: FieldValue.serverTimestamp(),
          deletedBy: uid,
        },
        { merge: true }
      )
      return NextResponse.json({ success: true })
    }

    if (action === 'approve-message' || action === 'reject-message') {
      const path = String(body.path || '').trim()
      const messageId = String(body.messageId || '').trim()
      const approved = action === 'approve-message'
      const payload = {
        moderationStatus: approved ? 'approved' : 'rejected',
        isFlagged: false,
        ...(approved
          ? {}
          : {
              deletedAt: FieldValue.serverTimestamp(),
              deletedBy: uid,
            }),
        updatedAt: FieldValue.serverTimestamp(),
      }

      if (path) {
        await db.doc(path).set(payload, { merge: true })
      } else if (messageId) {
        await db.collection('community-messages').doc(messageId).set(payload, { merge: true })
      } else {
        return NextResponse.json({ success: false, error: 'Message path or id required' }, { status: 400 })
      }
      return NextResponse.json({ success: true })
    }

    if (action === 'set-banned-words') {
      const bannedWords = Array.isArray(body.bannedWords)
        ? body.bannedWords.map((w: unknown) => String(w).toLowerCase().trim()).filter(Boolean)
        : []
      await db.doc(MODERATION_CONFIG_PATH).set(
        {
          bannedWords,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: uid,
        },
        { merge: true }
      )
      return NextResponse.json({ success: true, bannedWords })
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 })
  } catch (error) {
    console.error('[admin/moderation] POST failed:', error)
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Moderation action failed' },
      { status: 500 }
    )
  }
}
