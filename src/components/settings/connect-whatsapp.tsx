'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import type { SignupSetup } from '@/lib/whatsapp/embedded-signup'
import { readSignupMessage } from '@/lib/whatsapp/signup-message'

interface FacebookSdk {
  init: (options: Record<string, unknown>) => void
  login: (done: (answer: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>) => void
}
const sdk = () => (window as unknown as { FB?: FacebookSdk }).FB

/**
 * Meta's own window in place of copying ids and a token. Shows nothing until
 * the platform has it set up. `onDone` gets the answer of /api/whatsapp/config.
 */
export function ConnectWhatsApp({ pin, onDone }: { pin: string; onDone: (answer: { ok: boolean; data: Record<string, unknown> }) => Promise<void> }) {
  const t = useTranslations('Settings.whatsapp.signup')
  const [setup, setSetup] = useState<SignupSetup | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const number = useRef<{ phoneNumberId: string; wabaId: string } | null>(null)

  useEffect(() => {
    fetch('/api/whatsapp/signup')
      .then((res) => res.json())
      .then((data) => setSetup(data.setup ?? null))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!setup) return
    const start = () => {
      sdk()!.init({ appId: setup.appId, version: setup.version })
      setReady(true)
    }
    const listen = (event: MessageEvent) => {
      number.current = readSignupMessage(event.origin, event.data) ?? number.current
    }
    window.addEventListener('message', listen)
    if (sdk()) start()
    else {
      const script = document.createElement('script')
      script.src = 'https://connect.facebook.net/en_US/sdk.js'
      script.async = true
      script.crossOrigin = 'anonymous'
      script.onload = start
      script.onerror = () => toast.error(t('blocked'))
      document.body.append(script)
    }
    return () => window.removeEventListener('message', listen)
  }, [setup, t])

  if (!setup) return null

  async function save(code: string) {
    // The window tells the number just before or just after the code.
    for (let i = 0; !number.current && i < 20; i++) await new Promise((r) => setTimeout(r, 250))
    if (!number.current) {
      toast.error(t('noNumber'))
      return setBusy(false)
    }
    const answer = await fetch('/api/whatsapp/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        phone_number_id: number.current.phoneNumberId,
        waba_id: number.current.wabaId,
        meta_app_id: null,
        pin: pin.trim() || null,
      }),
    }).catch(() => null)
    await onDone({ ok: answer?.ok === true, data: (await answer?.json().catch(() => null)) ?? {} })
    setBusy(false)
  }

  function open() {
    number.current = null
    setBusy(true)
    sdk()!.login(
      ({ authResponse }) => {
        if (authResponse?.code) void save(authResponse.code)
        else setBusy(false) // closed before the end
      },
      { config_id: setup!.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {} } },
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
      <div className="min-w-0 flex-[1_1_16rem]">
        <p className="font-semibold text-foreground">{t('title')}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{t('text')}</p>
      </div>
      <Button className="min-h-10" disabled={!ready || busy} onClick={open}>
        {busy && <Loader2 className="animate-spin" />}
        {t('button')}
      </Button>
    </div>
  )
}
