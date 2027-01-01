import { useCallback, useState, useSyncExternalStore } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { useAuth, usePersonKey } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'

const CHANGED = 'setup-skip'
function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange)
  return () => window.removeEventListener(CHANGED, onChange)
}

/**
 * Whether this user put the setup of a page off. Kept with their login, so it holds on every device;
 * inside a client it is kept in this browser, for that client only.
 */
export function useSetupSkip(page: 'dashboard' | 'agents') {
  const t = useTranslations('SetupSkip')
  const { user, profile } = useAuth()
  const visiting = profile?.visiting === true
  const [saving, setSaving] = useState(false)
  const key = `setup_skipped_${page}`
  const clientKey = `${key}.${usePersonKey()}`
  const skippedHere = useSyncExternalStore(subscribe, () => visiting && localStorage.getItem(clientKey) === '1', () => false)
  const skipped = visiting ? skippedHere : user?.user_metadata?.[key] === true

  // The new user reaches `useAuth` through onAuthStateChange.
  const setSkipped = useCallback(async (next: boolean) => {
    if (visiting) {
      if (next) localStorage.setItem(clientKey, '1')
      else localStorage.removeItem(clientKey)
      window.dispatchEvent(new Event(CHANGED))
      return
    }
    setSaving(true)
    const { error } = await createClient().auth.updateUser({ data: { [key]: next } })
    if (error) toast.error(t('failed'))
    setSaving(false)
  }, [visiting, clientKey, key, t])

  return { skipped, setSkipped, saving }
}
