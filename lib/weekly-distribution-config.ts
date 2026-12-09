'use client'

import { db } from '@/lib/firebase'
import { doc, onSnapshot } from 'firebase/firestore'
import { mediaUrl } from '@/lib/media-url'

export type DistributionBannerImage = {
  id: string
  imageURL: string
  caption?: string
}

export type WeeklyDistributionConfig = {
  /** Onsite distribution photos only — used as the homepage banner slider */
  bannerImages: DistributionBannerImage[]
  /** Seconds between slides */
  speedSeconds: number
  autoplay: boolean
}

export const DEFAULT_WEEKLY_DISTRIBUTION: WeeklyDistributionConfig = {
  bannerImages: [],
  speedSeconds: 5,
  autoplay: true,
}

function resolveUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  return mediaUrl(raw.trim())
}

export function normalizeWeeklyDistributionConfig(
  data: Record<string, unknown> | null | undefined
): WeeklyDistributionConfig {
  if (!data) return DEFAULT_WEEKLY_DISTRIBUTION

  const rawImages = Array.isArray(data.bannerImages) ? data.bannerImages : []
  const bannerImages: DistributionBannerImage[] = rawImages
    .map((item, index) => {
      if (!item || typeof item !== 'object') return null
      const row = item as Record<string, unknown>
      const imageURL = resolveUrl(row.imageURL ?? row.url)
      if (!imageURL) return null
      return {
        id: typeof row.id === 'string' && row.id ? row.id : `dist-${index}`,
        imageURL,
        caption: typeof row.caption === 'string' ? row.caption : '',
      }
    })
    .filter((row): row is DistributionBannerImage => row !== null)

  const speed =
    typeof data.speedSeconds === 'number' && data.speedSeconds >= 2
      ? data.speedSeconds
      : DEFAULT_WEEKLY_DISTRIBUTION.speedSeconds

  return {
    bannerImages,
    speedSeconds: speed,
    autoplay: data.autoplay !== false,
  }
}

export function subscribeToWeeklyDistribution(
  callback: (config: WeeklyDistributionConfig) => void
): () => void {
  const ref = doc(db, 'platformConfig', 'weeklyDistribution')
  return onSnapshot(
    ref,
    (snap) => {
      callback(normalizeWeeklyDistributionConfig(snap.exists() ? (snap.data() as Record<string, unknown>) : null))
    },
    (error) => {
      console.error('[weekly-distribution] config listener failed:', error)
      callback(DEFAULT_WEEKLY_DISTRIBUTION)
    }
  )
}
