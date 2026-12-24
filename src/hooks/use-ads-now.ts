'use client'

import { useCallback, useEffect, useState } from 'react'

import type { AdsNow } from '@/app/api/ads/entities/route'
import type { AdEntity, AdSettings } from '@/lib/ads/control'
import type { Days } from '@/lib/dashboard/period'

/** All ads as Meta has them now. `ads` is null until they are there. */
export function useAdsNow({ from, to }: Days) {
  const [loaded, setLoaded] = useState<{ key: string; ads: AdsNow | null } | null>(null)
  const [again, setAgain] = useState(0)
  const key = `${from}/${to}`
  useEffect(() => {
    const abort = new AbortController()
    fetch(`/api/ads/entities?${new URLSearchParams({ from, to })}`, { signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        setLoaded({ key, ads: (await res.json()) as AdsNow })
      })
      .catch((err) => {
        if (abort.signal.aborted) return
        console.error('[ads] load failed:', err)
        setLoaded({ key, ads: null })
      })
    return () => abort.abort()
  }, [from, to, key, again])

  const update = (change: (ads: AdsNow) => AdsNow) => setLoaded((l) => (l?.ads ? { ...l, ads: change(l.ads) } : l))
  return {
    // The switches stay on the screen while another period loads.
    ads: loaded?.ads ?? null,
    failed: loaded !== null && loaded.ads === null,
    stale: loaded !== null && loaded.key !== key,
    reload: useCallback(() => setAgain((n) => n + 1), []),
    putEntity: (entity: AdEntity) =>
      update((ads) => ({ ...ads, entities: ads.entities.map((e) => (e.id === entity.id ? entity : e)) })),
    putSettings: (settings: AdSettings) => update((ads) => ({ ...ads, settings })),
  }
}
