'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Pick } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { AgencyPlan } from '@/lib/admin/clients';

import type { PlanRow } from './plans-box';
import { postJson } from './post-json';

/** What one agency may have, set by hand: for payments outside the app, or a favour. */
export function AgencyPlanDialog({ row, plans, onClose, onSaved }: {
  row: AgencyPlan & { id: string; name: string; ownLimit: number | null };
  plans: PlanRow[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('Agency.byHand');
  const tAgency = useTranslations('Agency');
  const [planId, setPlanId] = useState(row.planId ?? '');
  const [limit, setLimit] = useState(String(row.ownLimit ?? ''));
  const saved = row.paidUntil?.slice(0, 10) ?? '';
  const [until, setUntil] = useState(saved);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const { ok, data } = await postJson(`/api/admin/agencies/${row.id}`, {
      planId: planId || null,
      clientLimit: limit === '' ? null : Number(limit),
      // The day as it stood keeps its hour.
      paidUntil: !until ? null : until === saved ? row.paidUntil : `${until}T23:59:59Z`,
    }, 'PATCH').catch(() => ({ ok: false, data: {} as { error?: string } }));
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
            <DialogTitle>{row.name}</DialogTitle>
            <DialogDescription>{t('text')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="hand-plan">{t('plan')}</Label>
            <Pick id="hand-plan" className="h-10 w-full" value={planId} onChange={(e) => setPlanId(e.target.value)}>
              <option value="">{t('noPlan')}</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Pick>
          </div>
          <div className="space-y-2">
            <Label htmlFor="hand-limit">{t('limit')}</Label>
            <Input id="hand-limit" className="h-10" type="number" inputMode="numeric" min={0} step={1} placeholder={t('asPlan')} value={limit} onChange={(e) => setLimit(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="hand-until">{t('until')}</Label>
            <Input id="hand-until" className="h-10" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t('untilNote')}</p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tAgency('setup.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
