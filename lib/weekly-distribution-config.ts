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

/** Onsite Thursday distribution scenes already on Firebase (vests / packing / meal lines). */
const SEED_DISTRIBUTION_IMAGES: DistributionBannerImage[] = [
  {
    id: 'dist-seed-packing',
    imageURL:
      'https://storage.googleapis.com/passiveblessings-cc0ef.firebasestorage.app/homepage/hero/1783803576736-b0c0535e-25b9-4765-a05f-2e2d66fa6bf4.webp',
    caption: 'Packing line',
  },
  {
    id: 'dist-seed-handshake',
    imageURL:
      'https://storage.googleapis.com/passiveblessings-cc0ef.firebasestorage.app/homepage/hero/1783500641991-cbf2187c-de6d-494e-b9ac-7ad25d05ac3d.webp',
    caption: 'Onsite distribution',
  },
  {
    id: 'dist-seed-volunteers',
    imageURL:
      'https://storage.googleapis.com/passiveblessings-cc0ef.firebasestorage.app/homepage/hero/1783803150602-ca7dfd9d-0a10-43ba-a416-81dc64d7a14e.webp',
    caption: 'Volunteer team',
  },
  {
    id: 'dist-seed-meals',
    imageURL:
      'https://storage.googleapis.com/passiveblessings-cc0ef.firebasestorage.app/homepage/hero/1783802477721-2bf2dad2-9c41-464b-b328-e424d3a44750.webp',
    caption: 'Meal distribution',
  },
]

export const DEFAULT_WEEKLY_DISTRIBUTION: WeeklyDistributionConfig = {
  bannerImages: SEED_DISTRIBUTION_IMAGES,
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
    // Empty CMS doc → keep seed onsite slides until admin uploads their own
    bannerImages: bannerImages.length > 0 ? bannerImages : DEFAULT_WEEKLY_DISTRIBUTION.bannerImages,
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
