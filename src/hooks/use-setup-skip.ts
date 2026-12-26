import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'

import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'

/** Whether this user put the setup of a page off. Kept with their login, so it holds on every device. */
export function useSetupSkip(page: 'dashboard' | 'agents') {
  const t = useTranslations('SetupSkip')
  const { user } = useAuth()
  const [saving, setSaving] = useState(false)
  const key = `setup_skipped_${page}`
  const skipped = user?.user_metadata?.[key] === true

  // The new user reaches `useAuth` through onAuthStateChange.
  const setSkipped = useCallback(async (next: boolean) => {
    setSaving(true)
    const { error } = await createClient().auth.updateUser({ data: { [key]: next } })
    if (error) toast.error(t('failed'))
    setSaving(false)
  }, [key, t])

  return { skipped, setSkipped, saving }
}
