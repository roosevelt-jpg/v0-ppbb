import { auth } from '@/lib/firebase'
import { hasAdminAccess, hasBusinessAccess } from '@/lib/roles'
import { setAdminMfaSession } from '@/lib/admin-mfa-session'
import type { User } from '@/lib/types'

/** Hard navigation — avoids App Router + stale SW soft-nav timeouts after sign-in. */
export function hardNavigate(path: string): void {
  if (typeof window === 'undefined') return
  const next = path.startsWith('/') && !path.startsWith('//') ? path : '/'
  window.location.assign(next)
}

/**
 * Resolve where to send the user after a successful Firebase sign-in.
 * Admins get an MFA session when login codes are disabled, so /admin opens
 * immediately instead of bouncing through /admin/login and timing out.
 */
export async function resolvePostLoginPath(user: User): Promise<string> {
  const params = new URLSearchParams(window.location.search)
  const returnUrl = params.get('returnUrl') || params.get('redirect')
  if (returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//')) {
    if (hasAdminAccess(user) && returnUrl.startsWith('/admin')) {
      await ensureAdminMfaSession(user.id)
    }
    return returnUrl
  }

  if (hasAdminAccess(user)) {
    const mfa = await ensureAdminMfaSession(user.id)
    if (mfa !== 'ready') return '/admin/login'
    return '/admin'
  }

  if (hasBusinessAccess(user)) {
    return '/business/dashboard'
  }

  if (user.role === 'sponsor' || user.roles?.includes('sponsor')) {
    return '/sponsor'
  }

  return '/dashboard'
}

async function ensureAdminMfaSession(
  uid: string
): Promise<'ready' | 'otp_required' | 'failed'> {
  try {
    const token = await auth.currentUser?.getIdToken()
    if (!token || !auth.currentUser) return 'failed'

    const res = await fetch('/api/admin/login/request-otp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(15_000),
    })
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean
      otpRequired?: boolean
    }
    if (!res.ok || !json.success) return 'failed'
    if (json.otpRequired === false) {
      setAdminMfaSession(uid)
      return 'ready'
    }
    return 'otp_required'
  } catch {
    return 'failed'
  }
}
