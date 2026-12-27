'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { postJson } from '@/components/agency/post-json';
import { Pick } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NO_LIMITS, type Limits } from '@/lib/billing/spend';

const PARTS = ['whatsapp', 'ai'] as const;

/** The most to spend in a month, who hears about it, and what stops. */
export function LimitDialog({ limits, onClose, onSaved }: { limits: Limits; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('Billing.limit');
  const text = (n: number | null) => (n === null ? '' : String(n));
  const [amounts, setAmounts] = useState({ total: text(limits.total), whatsapp: text(limits.whatsapp), ai: text(limits.ai) });
  const [alerts, setAlerts] = useState(limits.alert_at);
  const [stops, setStops] = useState({ whatsapp: limits.whatsapp_stop, ai: limits.ai_stop });
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const amount = (value: string) => (value.trim() ? Number(value) : null);
    const body: Limits = {
      total: amount(amounts.total),
      whatsapp: amount(amounts.whatsapp),
      ai: amount(amounts.ai),
      alert_at: alerts,
      whatsapp_stop: stops.whatsapp,
      ai_stop: stops.ai,
    };
    const { ok, data } = await postJson('/api/billing', body, 'PUT').catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? t('failed'));
    toast.success(t('saved'));
    onSaved();
  }

  const input = (key: keyof typeof amounts) => ({
    type: 'number',
    min: 1,
    max: 1_000_000_000,
    step: 'any',
    inputMode: 'decimal' as const,
    value: amounts[key],
    placeholder: t('none'),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAmounts({ ...amounts, [key]: e.target.value }),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={save} className="space-y-5">
          <label className="block text-sm font-medium">
            {t('total')}
            <Input {...input('total')} autoFocus className="mt-1.5 h-11 font-normal" />
          </label>

          <fieldset>
            <legend className="text-sm font-medium">{t('tellMe')}</legend>
            <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
              {NO_LIMITS.alert_at.map((percent) => (
                <label key={percent} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm tabular-nums">
                  <Checkbox
                    checked={alerts.includes(percent)}
                    onCheckedChange={(on) => setAlerts(NO_LIMITS.alert_at.filter((x) => (x === percent ? on : alerts.includes(x))))}
                  />
                  {percent}%
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('tellMeText')}</p>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">{t('parts')}</legend>
            {PARTS.map((part) => (
              <div key={part} className="grid items-center gap-2 sm:grid-cols-[6rem_1fr_1.4fr]">
                <span className="text-sm">{t(`${part}.name`)}</span>
                <Input {...input(part)} aria-label={t(`${part}.amount`)} />
                <Pick
                  aria-label={t(`${part}.then`)}
                  disabled={!amounts[part].trim()}
                  value={stops[part] ? 'stop' : 'tell'}
                  onChange={(e) => setStops({ ...stops, [part]: e.target.value === 'stop' })}
                >
                  <option value="tell">{t('onlyTell')}</option>
                  <option value="stop">{t(`${part}.stop`)}</option>
                </Pick>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{t('partsText')}</p>
          </fieldset>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('cancel')}</Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t('save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
