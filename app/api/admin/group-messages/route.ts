import { NextRequest, NextResponse } from 'next/server'
import { getAdminDb } from '@/lib/firebase-admin'
import { serializeFirestoreDoc } from '@/lib/serialize-firestore'
import { requireAdminFromRequest, unauthorizedResponse } from '@/lib/admin-api-auth'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function isCommunityGroupMessagePath(path: string) {
  const parts = path.split('/')
  return (
    parts.length === 6 &&
    parts[0] === 'communities' &&
    parts[2] === 'groups' &&
    parts[4] === 'messages'
  )
}

export async function GET(request: NextRequest) {
  try {
    const uid = await requireAdminFromRequest(request, { anyAdmin: true })
    if (!uid) return unauthorizedResponse()

    const db = getAdminDb()
    const snapshot = await db.collectionGroup('messages').orderBy('timestamp', 'desc').limit(150).get()

    const messages = snapshot.docs
      .filter((doc) => isCommunityGroupMessagePath(doc.ref.path))
      .slice(0, 100)
      .map((doc) => {
        const pathParts = doc.ref.path.split('/')
        return {
          ...serializeFirestoreDoc(doc.id, doc.data() as Record<string, unknown>),
          communityId: pathParts[1] || '',
          groupId: pathParts[3] || '',
          path: doc.ref.path,
        }
      })

    return NextResponse.json({ success: true, data: messages })
  } catch (error) {
    console.error('[v0] Admin group messages fetch error:', error)
    const message = error instanceof Error ? error.message : 'Failed to fetch messages'
    if (message.includes('index')) {
      console.error(
        '[v0] Create a Firestore collection group index for messages.timestamp in Firebase Console:',
        message
      )
    }
    return NextResponse.json(
      { success: false, error: message.includes('index') ? 'Firestore index required for group messages' : 'Failed to fetch messages', data: [] },
      { status: 500 }
    )
  }
}
