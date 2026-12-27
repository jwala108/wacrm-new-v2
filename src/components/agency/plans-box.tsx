'use client';

import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Box, Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

import { postJson } from './post-json';

export interface PlanRow { id: string; name: string; price: number; client_limit: number | null; is_on: boolean }

/** The platform's price list for agencies. */
export function PlansBox({ plans, onSaved }: { plans: PlanRow[]; onSaved: () => Promise<void> }) {
  const t = useTranslations('Agency.plans');
  const tPlan = useTranslations('Agency.plan');
  const tAgency = useTranslations('Agency');
  const format = useFormatter();
  const [editing, setEditing] = useState<PlanRow | 'new' | null>(null);
  return (
    <Box title={t('title')} text={t('text')} aside={<Button type="button" variant="outline" onClick={() => setEditing('new')}><Plus /> {t('new')}</Button>}>
      {plans.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {plans.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 p-3.5">
              <div className="min-w-0 flex-[1_1_10rem]">
                <p className="font-medium">{p.name}</p>
                <p className="text-sm text-muted-foreground">
                  {tPlan('month', { price: format.number(p.price, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }) })} ·{' '}
                  {p.client_limit === null ? tPlan('anyClients') : tAgency('clientCount', { count: p.client_limit })}
                </p>
              </div>
              {!p.is_on && <Pill>{t('off')}</Pill>}
              <Button type="button" variant="outline" onClick={() => setEditing(p)}>{t('edit')}</Button>
            </li>
          ))}
        </ul>
      )}
      {editing && <PlanDialog plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={onSaved} />}
    </Box>
  );
}

function PlanDialog({ plan, onClose, onSaved }: { plan: PlanRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('Agency.plans');
  const tAgency = useTranslations('Agency');
  const [name, setName] = useState(plan?.name ?? '');
  const [price, setPrice] = useState(String(plan?.price ?? ''));
  const [limit, setLimit] = useState(String(plan?.client_limit ?? ''));
  const [isOn, setIsOn] = useState(plan?.is_on ?? true);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const { ok, data } = await postJson('/api/admin/plans', {
      ...(plan && { id: plan.id }), name, price: Number(price), clientLimit: limit ? Number(limit) : null, isOn,
    }, 'PUT').catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? tAgency('actionFailed'));
    onClose();
    await onSaved();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <DialogHeader>
            <DialogTitle>{plan?.name ?? t('new')}</DialogTitle>
            <DialogDescription>{t('priceNote')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="plan-name">{tAgency('nameLabel')}</Label>
            <Input id="plan-name" className="h-10" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="plan-price">{t('price')}</Label>
              <Input id="plan-price" className="h-10" type="number" inputMode="numeric" required min={1} step={1} value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plan-limit">{t('limit')}</Label>
              <Input id="plan-limit" className="h-10" type="number" inputMode="numeric" min={1} step={1} placeholder={t('noLimit')} value={limit} onChange={(e) => setLimit(e.target.value)} />
            </div>
          </div>
          <label className="flex min-h-10 items-center justify-between gap-3 text-sm font-medium">
            {t('isOn')}
            <Switch checked={isOn} onCheckedChange={setIsOn} />
          </label>
          <DialogFooter>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tAgency('setup.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
