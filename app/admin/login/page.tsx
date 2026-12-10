'use client'

import React, { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { DEFAULT_LOGO_ON_LIGHT_BG } from '@/lib/logo-manager'
import { useAuth } from '@/lib/auth-context'
import { logoutUser, sendPasswordReset } from '@/lib/auth'
import { hasAdminAccess } from '@/lib/roles'
import { auth, db } from '@/lib/firebase'
import { signInWithEmailAndPassword, setPersistence, browserLocalPersistence } from 'firebase/auth'
import { doc, getDoc } from 'firebase/firestore'
import { recordAdminAudit } from '@/lib/admin-audit'
import { formatAdminRoleLabel } from '@/lib/audit-log-shared'
import type { User } from '@/lib/types'
import {
  clearAdminMfaSession,
  hasValidAdminMfaSession,
  setAdminMfaSession,
} from '@/lib/admin-mfa-session'

type LoginStep = 1 | 2 | 3

function adminSignInErrorMessage(code: string, err: unknown): string {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Incorrect email or password. If your browser filled in a saved password, clear the field and type it yourself — or use “Forgot password?” below to set a new one.'
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts, so this account is temporarily blocked. Wait a few minutes, or use “Forgot password?” below — setting a new password unblocks it straight away.'
    case 'auth/user-disabled':
      return 'This account has been disabled. Ask a super admin to re-enable it.'
    case 'auth/network-request-failed':
      return 'Could not reach the sign-in service. Check your internet connection and try again.'
    case 'auth/password-does-not-meet-requirements':
      return 'Your password no longer meets the password rules. Use “Forgot password?” below to set a new one.'
    default:
      if (err instanceof Error && err.message) return err.message
      return 'An unexpected error occurred. Please try again.'
  }
}

function AdminLoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, loading: authLoading } = useAuth()
  const [step, setStep] = useState<LoginStep>(1)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [maskedEmail, setMaskedEmail] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [loading, setLoading] = useState(false)
  const [resetSending, setResetSending] = useState(false)
  const autoOtpRequested = React.useRef(false)
  const passwordFlowActive = React.useRef(false)

  const returnUrl = searchParams.get('returnUrl') || '/admin'
  const safeReturnUrl = returnUrl.startsWith('/admin') ? returnUrl : '/admin'

  useEffect(() => {
    if (searchParams.get('reason') === 'idle') {
      setInfo('You were signed out. Sign in again — a saved login lasts 30 days.')
    }
    try {
      const saved = localStorage.getItem('pb_remember_email')
      if (saved && saved.includes('@')) setEmail((current) => current || saved)
    } catch {
      /* ignore */
    }
  }, [searchParams])

  useEffect(() => {
    if (authLoading) return
    if (user && hasAdminAccess(user) && hasValidAdminMfaSession(user.id)) {
      window.location.assign(safeReturnUrl)
      return
    }
    if (passwordFlowActive.current) return
    // Already signed in as admin but MFA not done — jump to code step and resend once
    if (user && hasAdminAccess(user) && !hasValidAdminMfaSession(user.id) && step !== 3) {
      setEmail(user.email || '')
      setMaskedEmail(maskEmail(user.email || ''))
      setStep(3)
      if (!autoOtpRequested.current) {
        autoOtpRequested.current = true
        void requestOtpForCurrentUser()
      }
    }
  }, [authLoading, user, router, safeReturnUrl, step])

  function maskEmail(value: string) {
    const [local, domain] = value.split('@')
    if (!local || !domain) return value
    const visible = local.slice(0, Math.min(2, local.length))
    return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}@${domain}`
  }

  async function requestOtpForCurrentUser() {
    try {
      const token = await auth.currentUser?.getIdToken(true)
      if (!token) return
      setLoading(true)
      setError('')
      const res = await fetch('/api/admin/login/request-otp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        await logoutUser()
        clearAdminMfaSession()
        setStep(2)
        setError(json.error || 'Failed to send login code. Please try again.')
        return
      }
      if (json.otpRequired === false && auth.currentUser) {
        await finishPasswordOnlyLogin(auth.currentUser.uid)
        return
      }
      if (json.email) setMaskedEmail(maskEmail(String(json.email)))
      setInfo('We sent a 6-digit code to your email.')
    } catch (err) {
      console.error('[admin login] request otp', err)
      setError('Failed to send login code. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const completeLoginAudit = (profile: User) => {
    void recordAdminAudit({
      adminId: profile.id,
      adminEmail: profile.email || email,
      adminName:
        `${profile.firstName || ''} ${profile.lastName || ''}`.trim() || profile.email || email,
      adminRole: formatAdminRoleLabel(profile.role || 'admin'),
      actionType: 'login',
      action: 'Admin login successful (email OTP verified)',
      entityType: 'auth',
      status: 'success',
      route: safeReturnUrl,
    })
  }

  async function finishPasswordOnlyLogin(uid: string, knownProfile?: User) {
    setAdminMfaSession(uid)
    try {
      if (email.trim()) localStorage.setItem('pb_remember_email', email.trim())
    } catch {
      /* ignore */
    }
    let profile = knownProfile
    if (!profile) {
      const snap = await getDoc(doc(db, 'users', uid))
      if (snap.exists()) profile = { id: snap.id, ...snap.data() } as User
    }
    if (profile) {
      void recordAdminAudit({
        adminId: profile.id,
        adminEmail: profile.email || email,
        adminName:
          `${profile.firstName || ''} ${profile.lastName || ''}`.trim() || profile.email || email,
        adminRole: formatAdminRoleLabel(profile.role || 'admin'),
        actionType: 'login',
        action: 'Admin login successful (password only — login code is turned off)',
        entityType: 'auth',
        status: 'success',
        route: safeReturnUrl,
      })
    }
    // Hard navigate — soft router.replace was timing out (HTTP 504) behind the PWA worker.
    window.location.assign(safeReturnUrl)
  }

  const handleForgotPassword = async () => {
    setError('')
    setInfo('')
    setResetSending(true)
    try {
      const result = await sendPasswordReset(email, '/admin/login')
      if (!result.success) {
        setError(result.error || 'Could not send the reset email. Please try again.')
        return
      }
      setPassword('')
      setInfo(
        `If ${email} has an account, a password reset link is on its way. Check your inbox and spam folder, set a new password, then sign in here with it.`
      )
    } finally {
      setResetSending(false)
    }
  }

  const handleEmailContinue = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const trimmed = email.trim()
    if (!trimmed.includes('@')) {
      setError('Enter a valid admin email address.')
      return
    }
    setEmail(trimmed)
    setStep(2)
  }

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setLoading(true)
    // Signing in flips `user` in auth-context, which would otherwise fire a
    // second request-otp from the effect above while this one is in flight.
    autoOtpRequested.current = true
    passwordFlowActive.current = true

    try {
      await setPersistence(auth, browserLocalPersistence)
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password)
      await credential.user.getIdToken(true)

      const snap = await getDoc(doc(db, 'users', credential.user.uid))
      if (!snap.exists()) {
        await logoutUser()
        clearAdminMfaSession()
        setError(
          'Your login works, but your admin profile was never created. Open Admin Setup, enter your access code again, and finish with this same email and password.'
        )
        setLoading(false)
        return
      }

      const profile = { id: snap.id, ...snap.data() } as User

      if (!hasAdminAccess(profile)) {
        void recordAdminAudit({
          adminId: profile.id || 'unknown',
          adminEmail: profile.email || email,
          adminName: `${profile.firstName || ''} ${profile.lastName || ''}`.trim() || email,
          adminRole: formatAdminRoleLabel(profile.role || 'unknown'),
          actionType: 'login_failed',
          action: 'Admin login denied — not an admin account',
          entityType: 'auth',
          status: 'failed',
          failureReason: 'Account lacks admin access',
        })
        await logoutUser()
        clearAdminMfaSession()
        setError('This account does not have admin access. Use the member login at /login instead.')
        setLoading(false)
        return
      }

      const token = await credential.user.getIdToken()
      const otpRes = await fetch('/api/admin/login/request-otp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: email.trim() }),
      })
      const otpJson = await otpRes.json().catch(() => ({}))
      if (!otpRes.ok || !otpJson.success) {
        await logoutUser()
        clearAdminMfaSession()
        setError(otpJson.error || 'Could not send login code. Please try again.')
        setLoading(false)
        return
      }
      if (otpJson.otpRequired === false) {
        await finishPasswordOnlyLogin(credential.user.uid, profile)
        return
      }
      setMaskedEmail(maskEmail(String(otpJson.email || email)))
      setInfo('We sent a 6-digit code to your email.')
      setOtpCode('')
      setStep(3)
      setLoading(false)
    } catch (err) {
      console.error('[v0] Admin login error:', err)
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code: string }).code) : ''
      const message = adminSignInErrorMessage(code, err)
      void recordAdminAudit({
        adminId: 'unauthenticated',
        adminEmail: email.trim().toLowerCase(),
        adminName: email.trim(),
        adminRole: 'unknown',
        actionType: 'login_failed',
        action: 'Admin login error',
        entityType: 'auth',
        status: 'failed',
        failureReason: code ? `${code}: ${message}` : message,
      })
      setError(message)
      setLoading(false)
    } finally {
      passwordFlowActive.current = false
    }
  }

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const token = await auth.currentUser?.getIdToken(true)
      if (!token || !auth.currentUser) {
        setError('Session expired. Please sign in again.')
        setStep(1)
        setPassword('')
        setLoading(false)
        return
      }

      const res = await fetch('/api/admin/login/verify-otp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: otpCode.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setError(json.error || 'Invalid code. Please try again.')
        setLoading(false)
        return
      }

      const uid = auth.currentUser.uid
      setAdminMfaSession(uid)
      try {
        if (email.trim()) localStorage.setItem('pb_remember_email', email.trim())
      } catch {
        /* ignore */
      }

      const snap = await getDoc(doc(db, 'users', uid))
      if (snap.exists()) {
        completeLoginAudit({ id: snap.id, ...snap.data() } as User)
      }

      window.location.assign(safeReturnUrl)
    } catch (err) {
      console.error('[admin login] verify otp', err)
      setError('Could not verify code. Please try again.')
      setLoading(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '12px',
    fontSize: '16px',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    boxSizing: 'border-box',
    backgroundColor: 'var(--input)',
    color: 'var(--foreground)',
  }

  const buttonStyle: React.CSSProperties = {
    width: '100%',
    padding: '14px',
    minHeight: '44px',
    fontSize: '16px',
    fontWeight: 600,
    backgroundColor: '#000',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    cursor: loading ? 'not-allowed' : 'pointer',
    opacity: loading ? 0.6 : 1,
  }

  return (
    <div
      style={{
        width: '100%',
        maxWidth: '420px',
        margin: '0 auto',
        padding: '24px 20px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ width: '100%' }}>
        <div style={{ textAlign: 'center', marginBottom: '20px' }}>
          <Link
            href="/"
            style={{
              display: 'inline-flex',
              justifyContent: 'center',
              alignItems: 'center',
              marginBottom: 12,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={DEFAULT_LOGO_ON_LIGHT_BG}
              alt="Passive Blessings"
              style={{
                display: 'block',
                height: 56,
                width: 'auto',
                maxWidth: 'min(260px, 75vw)',
                objectFit: 'contain',
                backgroundColor: 'transparent',
              }}
              decoding="async"
            />
          </Link>
          <p style={{ fontSize: '15px', color: 'var(--muted-foreground)', margin: 0 }}>
            Admin sign-in · Step {step} of 3
          </p>
        </div>

        <div
          style={{
            backgroundColor: 'var(--card)',
            borderRadius: '12px',
            boxShadow: '0 4px 6px rgba(0, 0, 0, 0.1)',
            padding: 'clamp(20px, 5vw, 32px)',
            border: '1px solid var(--border)',
          }}
        >
          {step === 1 && (
            <form
              onSubmit={handleEmailContinue}
              style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '14px',
                    fontWeight: 500,
                    marginBottom: '8px',
                    color: 'var(--foreground)',
                  }}
                >
                  Email Address
                </label>
                <input
                  type="email"
                  name="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="username"
                  placeholder="admin@example.com"
                  style={inputStyle}
                />
              </div>
              {error && (
                <div
                  className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300"
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    fontSize: '14px',
                  }}
                >
                  {error}
                </div>
              )}
              {info && !error && (
                <div
                  style={{
                    padding: '12px',
                    backgroundColor: 'var(--muted)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    color: 'var(--foreground)',
                    fontSize: '14px',
                  }}
                >
                  {info}
                </div>
              )}
              <button type="submit" style={buttonStyle}>
                Continue
              </button>
            </form>
          )}

          {step === 2 && (
            <form
              onSubmit={handlePasswordSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted-foreground)' }}>
                Signing in as <strong>{email}</strong>
              </p>
              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '14px',
                    fontWeight: 500,
                    marginBottom: '8px',
                    color: 'var(--foreground)',
                  }}
                >
                  Password
                </label>
                <input
                  type="email"
                  name="username"
                  autoComplete="username"
                  value={email}
                  readOnly
                  tabIndex={-1}
                  aria-hidden="true"
                  style={{ position: 'absolute', left: '-9999px', height: 0, opacity: 0 }}
                />
                <input
                  type="password"
                  name="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  style={inputStyle}
                />
              </div>
              {error && (
                <div
                  className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300"
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    fontSize: '14px',
                  }}
                >
                  {error}
                </div>
              )}
              {info && !error && (
                <div
                  style={{
                    padding: '12px',
                    backgroundColor: 'var(--muted)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    color: 'var(--foreground)',
                    fontSize: '14px',
                  }}
                >
                  {info}
                </div>
              )}
              <button type="submit" disabled={loading} style={buttonStyle}>
                {loading ? 'Checking…' : 'Continue'}
              </button>
              <button
                type="button"
                disabled={loading || resetSending}
                onClick={() => void handleForgotPassword()}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--foreground)',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                {resetSending ? 'Sending reset link…' : 'Forgot password?'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep(1)
                  setPassword('')
                  setError('')
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--muted-foreground)',
                  fontSize: '14px',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Use a different email
              </button>
            </form>
          )}

          {step === 3 && (
            <form
              onSubmit={handleOtpSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              <p style={{ margin: 0, fontSize: '14px', color: 'var(--muted-foreground)' }}>
                Enter the 6-digit code we emailed to{' '}
                <strong>{maskedEmail || email}</strong>.
              </p>
              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '14px',
                    fontWeight: 500,
                    marginBottom: '8px',
                    color: 'var(--foreground)',
                  }}
                >
                  Login code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                  autoComplete="one-time-code"
                  placeholder="000000"
                  style={{ ...inputStyle, letterSpacing: '0.35em', fontWeight: 700 }}
                />
              </div>
              {info && !error && (
                <div
                  style={{
                    padding: '12px',
                    backgroundColor: 'var(--muted)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    color: 'var(--foreground)',
                    fontSize: '14px',
                  }}
                >
                  {info}
                </div>
              )}
              {error && (
                <div
                  className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300"
                  style={{
                    padding: '12px',
                    borderRadius: '8px',
                    fontSize: '14px',
                  }}
                >
                  {error}
                </div>
              )}
              <button type="submit" disabled={loading || otpCode.length !== 6} style={buttonStyle}>
                {loading ? 'Verifying…' : 'Verify & enter admin'}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void requestOtpForCurrentUser()}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--muted-foreground)',
                  fontSize: '14px',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Resend code
              </button>
              <button
                type="button"
                onClick={async () => {
                  await logoutUser()
                  clearAdminMfaSession()
                  autoOtpRequested.current = false
                  setStep(1)
                  setPassword('')
                  setOtpCode('')
                  setError('')
                  setInfo('')
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--muted-foreground)',
                  fontSize: '14px',
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Start over
              </button>
            </form>
          )}

          <p style={{ textAlign: 'center', fontSize: '14px', color: 'var(--muted-foreground)', marginTop: '20px' }}>
            New admin with an invitation code?{' '}
            <Link
              href="/admin/setup"
              style={{ color: 'var(--foreground)', fontWeight: 600, textDecoration: 'underline' }}
            >
              Complete setup
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}

export default function AdminLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-screen">
          <p className="text-muted-foreground">Loading…</p>
        </div>
      }
    >
      <AdminLoginForm />
    </Suspense>
  )
}
