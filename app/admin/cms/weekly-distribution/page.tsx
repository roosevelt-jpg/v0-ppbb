'use client'

import React, { useEffect, useState } from 'react'
import { AdminPageLayout } from '@/components/admin-page-layout'
import { CheckCircle2, AlertCircle, ChevronDown, ChevronUp, Plus, Trash2, Upload } from 'lucide-react'
import { uploadImageToFirebase } from '@/lib/upload-utils'
import { BUTTON_LABEL_COMPACT } from '@/lib/admin-design-system'
import {
  DEFAULT_WEEKLY_DISTRIBUTION,
  subscribeToWeeklyDistribution,
  type DistributionBannerImage,
  type WeeklyDistributionConfig,
} from '@/lib/weekly-distribution-config'
import { auth } from '@/lib/firebase'

export default function AdminWeeklyDistributionCmsPage() {
  const [config, setConfig] = useState<WeeklyDistributionConfig>(DEFAULT_WEEKLY_DISTRIBUTION)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => subscribeToWeeklyDistribution(setConfig), [])

  const handleSave = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const token = await auth.currentUser?.getIdToken()
      const res = await fetch('/api/platform-config/weeklyDistribution', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(config),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Save failed')
      setMessage({
        type: 'success',
        text: 'Thursday distribution banner images saved. Homepage slider updates instantly.',
      })
    } catch (error: unknown) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to save',
      })
    } finally {
      setSaving(false)
    }
  }

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return
    setUploading(true)
    setMessage(null)
    try {
      const added: DistributionBannerImage[] = []
      for (const file of Array.from(files)) {
        const url = await uploadImageToFirebase(file, 'homepage/weekly-distribution', {
          preset: 'distributionBanner',
        })
        added.push({
          id: `dist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          imageURL: url,
          caption: '',
        })
      }
      setConfig((prev) => ({
        ...prev,
        bannerImages: [...prev.bannerImages, ...added],
      }))
    } catch (error: unknown) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Upload failed',
      })
    } finally {
      setUploading(false)
    }
  }

  const removeImage = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      bannerImages: prev.bannerImages.filter((img) => img.id !== id),
    }))
  }

  const moveImage = (index: number, direction: 'up' | 'down') => {
    setConfig((prev) => {
      const next = [...prev.bannerImages]
      const target = direction === 'up' ? index - 1 : index + 1
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...prev, bannerImages: next }
    })
  }

  return (
    <AdminPageLayout
      title="Thursday distribution banner"
      subtitle="Onsite distribution photos only — these slide behind the Weekly Thursday Distribution strip on the homepage"
    >
      <div className="space-y-6 max-w-3xl">
        {message ? (
          <div
            className={`flex items-center gap-2 p-4 rounded-lg border ${
              message.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <p className="text-sm">{message.text}</p>
          </div>
        ) : null}

        <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">Sliding background images</h2>
            <p className="text-sm text-neutral-600 mt-1">
              Upload only onsite Thursday distribution photos (vests, packing, meal lines). Any size is
              fine — each photo is auto-cropped to a wide banner and fills the homepage strip.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-neutral-900 text-white text-sm font-semibold cursor-pointer">
            <Upload className="h-4 w-4" />
            {uploading ? 'Uploading…' : 'Add distribution photos'}
            <input
              type="file"
              accept="image/*,image/gif"
              multiple
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                void addImages(e.target.files)
                e.target.value = ''
              }}
            />
          </label>

          {config.bannerImages.length === 0 ? (
            <p className="text-sm text-neutral-500 border border-dashed border-neutral-300 rounded-lg p-6 text-center">
              No distribution photos yet. Add at least one so the homepage banner can slide.
            </p>
          ) : (
            <ul className="space-y-3">
              {config.bannerImages.map((img, index) => (
                <li
                  key={img.id}
                  className="flex gap-3 items-start border border-neutral-200 rounded-lg p-3 bg-neutral-50"
                >
                  <img
                    src={img.imageURL}
                    alt=""
                    className="w-36 h-[3.75rem] object-cover object-center rounded-md bg-neutral-200 shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <p className="text-xs text-neutral-500 truncate">{img.imageURL}</p>
                    <input
                      value={img.caption || ''}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          bannerImages: prev.bannerImages.map((row) =>
                            row.id === img.id ? { ...row, caption: e.target.value } : row
                          ),
                        }))
                      }
                      placeholder="Optional caption (admin only)"
                      className="w-full border border-neutral-300 rounded-md px-3 py-2 text-sm bg-white"
                    />
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <button
                      type="button"
                      className="p-2 rounded-md border border-neutral-300 bg-white"
                      aria-label="Move up"
                      onClick={() => moveImage(index, 'up')}
                      disabled={index === 0}
                    >
                      <ChevronUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="p-2 rounded-md border border-neutral-300 bg-white"
                      aria-label="Move down"
                      onClick={() => moveImage(index, 'down')}
                      disabled={index === config.bannerImages.length - 1}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="p-2 rounded-md border border-red-200 text-red-700 bg-white"
                      aria-label="Remove"
                      onClick={() => removeImage(img.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-neutral-200">
            <label className="text-sm text-neutral-800">
              Seconds between slides
              <input
                type="number"
                min={2}
                max={20}
                value={config.speedSeconds}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    speedSeconds: Math.max(2, Number(e.target.value) || 5),
                  }))
                }
                className="mt-1 w-full border border-neutral-300 rounded-md px-3 py-2 text-sm bg-white min-h-[44px]"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-800 mt-6 sm:mt-8">
              <input
                type="checkbox"
                checked={config.autoplay}
                onChange={(e) => setConfig((prev) => ({ ...prev, autoplay: e.target.checked }))}
              />
              Autoplay slider
            </label>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className={`${BUTTON_LABEL_COMPACT} min-h-[44px] px-5 rounded-lg bg-neutral-900 text-white font-semibold disabled:opacity-60 inline-flex items-center gap-2`}
          >
            <Plus className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save distribution banner'}
          </button>
        </div>
      </div>
    </AdminPageLayout>
  )
}
