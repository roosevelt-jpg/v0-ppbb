'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { format } from 'date-fns'
import { getEventLocationLabel, isMapsOrWebUrl } from '@/lib/event-utils'
import {
  DEFAULT_WEEKLY_DISTRIBUTION,
  subscribeToWeeklyDistribution,
  type WeeklyDistributionConfig,
} from '@/lib/weekly-distribution-config'

function toEventDate(value: unknown): Date | null {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    try {
      const date = (value as { toDate: () => Date }).toDate()
      return Number.isNaN(date.getTime()) ? null : date
    } catch {
      return null
    }
  }
  const parsed = new Date(value as string)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

type ListedEvent = {
  id: string
  title: string
  date: Date
  location: string
  score: number
}

function distributionScore(data: Record<string, unknown>): number {
  const text = `${data.title || ''} ${data.category || ''} ${data.description || ''}`.toLowerCase()
  let score = 0
  if (/distribution/.test(text)) score += 5
  if (/weekly|thursday|meal|food|ration/.test(text)) score += 2
  return score
}

export function HomeWeeklyDistribution() {
  const [event, setEvent] = useState<ListedEvent | null>(null)
  const [ready, setReady] = useState(false)
  const [bannerConfig, setBannerConfig] = useState<WeeklyDistributionConfig>(
    DEFAULT_WEEKLY_DISTRIBUTION
  )
  const [slide, setSlide] = useState(0)

  useEffect(() => subscribeToWeeklyDistribution(setBannerConfig), [])

  useEffect(() => {
    const eventsQuery = query(collection(db, 'events'), where('status', '==', 'published'))
    return onSnapshot(
      eventsQuery,
      (snapshot) => {
        const today = new Date()
        today.setHours(0, 0, 0, 0)
        const upcoming = snapshot.docs
          .map((docSnap) => {
            const data = docSnap.data() as Record<string, unknown>
            const date = toEventDate(data.startDate) || toEventDate(data.date)
            if (!date || date < today) return null
            const labeled = getEventLocationLabel({
              locationName: typeof data.locationName === 'string' ? data.locationName : '',
              locationAddress: typeof data.locationAddress === 'string' ? data.locationAddress : '',
              location: typeof data.location === 'string' ? data.location : '',
            })
            const area = [data.locationCity, data.locationEmirate, data.locationCountry]
              .map((part) => (typeof part === 'string' ? part.trim() : ''))
              .filter((part) => part && !isMapsOrWebUrl(part))
              .join(', ')
            const location = labeled !== 'Location TBA' ? labeled : area
            return {
              id: docSnap.id,
              title: String(data.title || 'Weekly distribution'),
              date,
              location,
              score: distributionScore(data),
            }
          })
          .filter((item): item is ListedEvent => item !== null)
          .sort((a, b) => b.score - a.score || a.date.getTime() - b.date.getTime())
        setEvent(upcoming[0] || null)
        setReady(true)
      },
      () => setReady(true)
    )
  }, [])

  const bgImages = bannerConfig.bannerImages.map((img) => img.imageURL).filter(Boolean)
  const bgKey = bgImages.join('|')
  const slideMs = Math.max(2, bannerConfig.speedSeconds) * 1000

  useEffect(() => {
    setSlide(0)
  }, [bgKey])

  useEffect(() => {
    if (!bannerConfig.autoplay || bgImages.length < 2) return
    const timer = window.setInterval(() => {
      setSlide((i) => (i + 1) % bgImages.length)
    }, slideMs)
    return () => window.clearInterval(timer)
  }, [bannerConfig.autoplay, bgImages.length, slideMs])

  const registerHref = event
    ? `/dashboard/events?intent=register&eventId=${event.id}`
    : '/signup'
  const checkInHref = event
    ? `/dashboard/events?intent=checkin&eventId=${event.id}`
    : '/login?returnUrl=%2Fdashboard%2Fevents'

  return (
    <section className="relative w-full overflow-hidden text-white aspect-[5/4] min-h-[18rem] max-h-[28rem] sm:aspect-[2.4/1] sm:min-h-[20rem] sm:max-h-[26rem] flex items-center">
      <div className="absolute inset-0 bg-[#111111]" aria-hidden>
        {bgImages.length > 0 ? (
          bgImages.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${src}-${i}`}
              src={src}
              alt=""
              className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-1000 ease-out"
              style={{ opacity: i === slide ? 1 : 0 }}
              decoding="async"
            />
          ))
        ) : null}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(105deg, rgba(8,8,8,0.92) 0%, rgba(8,8,8,0.72) 42%, rgba(8,8,8,0.45) 100%)',
          }}
        />
      </div>

      <div className="relative z-10 w-full max-w-[72rem] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/80">
          Weekly distribution
        </p>
        <h1 className="mt-2 text-3xl sm:text-4xl md:text-5xl font-bold font-headline max-w-3xl">
          {ready && event ? event.title : 'Register and check in'}
        </h1>
        <p className="mt-3 text-sm sm:text-base text-white/85 max-w-2xl leading-relaxed">
          {event
            ? `${format(event.date, 'EEEE d MMMM yyyy')}${event.location ? ` · ${event.location}` : ''}. Tap Register, then open Check in on your events list to show your QR code.`
            : 'Create a free individual or business account. No payment. Then register for the distribution and check in.'}
        </p>
        <div className="mt-6 flex flex-col sm:flex-row gap-3">
          <Link
            href={registerHref}
            className="inline-flex items-center justify-center min-h-[48px] px-5 rounded-lg bg-white text-neutral-900 text-sm font-semibold"
          >
            Register
          </Link>
          <Link
            href={checkInHref}
            className="inline-flex items-center justify-center min-h-[48px] px-5 rounded-lg border border-white/90 text-white text-sm font-semibold bg-black/25 backdrop-blur-[2px]"
          >
            Check in
          </Link>
        </div>
      </div>
    </section>
  )
}
