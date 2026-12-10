'use client'

import React from 'react'
import { DashboardHeaderActions } from '@/components/dashboard-header-actions'

interface DashboardTopBarProps {
  title: string
  welcome?: string
  onLogout: () => void | Promise<void>
  logoutLabel?: string
  /** Optional mobile menu toggle (business/member sidebars) */
  trailing?: React.ReactNode
  className?: string
}

function useLiveDateTime() {
  const [dateTime, setDateTime] = React.useState('')

  React.useEffect(() => {
    const update = () => {
      const now = new Date()
      // Compact format so it never collides with the welcome line
      setDateTime(
        new Intl.DateTimeFormat('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(now)
      )
    }
    update()
    const interval = setInterval(update, 60000)
    return () => clearInterval(interval)
  }, [])

  return dateTime
}

/**
 * Unified dashboard header: title (left) · welcome/date + actions (right).
 * Welcome and date stack so they never overlap the toolbar.
 */
export function DashboardTopBar({
  title,
  welcome,
  onLogout,
  logoutLabel = 'Sign out',
  trailing,
  className = '',
}: DashboardTopBarProps) {
  const dateTime = useLiveDateTime()

  return (
    <header
      className={`shrink-0 border-b border-neutral-200 bg-white px-4 sm:px-6 py-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-3 min-h-[40px] min-w-0">
        <h1 className="font-headline text-base sm:text-lg font-bold text-neutral-900 truncate min-w-0">
          {title}
        </h1>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
          <div className="hidden sm:flex flex-col items-end justify-center min-w-0 max-w-[14rem] lg:max-w-[18rem]">
            {welcome ? (
              <p className="text-sm text-neutral-700 truncate w-full text-right" dir="ltr">
                {welcome}
              </p>
            ) : null}
            <p className="text-xs text-neutral-500 truncate w-full text-right tabular-nums">
              {dateTime || '…'}
            </p>
          </div>
          <DashboardHeaderActions onLogout={onLogout} logoutLabel={logoutLabel} />
          {trailing}
        </div>
      </div>

      <div className="sm:hidden mt-1.5 flex flex-col gap-0.5 min-w-0">
        {welcome ? (
          <p className="text-xs text-neutral-700 truncate" dir="ltr">
            {welcome}
          </p>
        ) : null}
        <p className="text-xs text-neutral-500 truncate tabular-nums">{dateTime || '…'}</p>
      </div>
    </header>
  )
}
