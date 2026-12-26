'use client'

import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import { useSetupSkip } from '@/hooks/use-setup-skip'

/** "Skip for now" on a setup page, "Finish setup" on the real page behind it. */
export function SetupSkipButton({ page, className }: { page: 'dashboard' | 'agents'; className?: string }) {
  const t = useTranslations('SetupSkip')
  const { skipped, setSkipped, saving } = useSetupSkip(page)
  return (
    <Button
      variant={skipped ? 'link' : 'outline'}
      size="sm"
      className={className}
      disabled={saving}
      onClick={() => void setSkipped(!skipped)}
    >
      {t(skipped ? 'finish' : 'skip')}
    </Button>
  )
}
