'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { rupees } from '@/lib/billing/spend';

import { ConnectionForm } from './connection-form';
import { api, errorText, type AgentConfig } from './shared';

/** The models of the platform or agency; a key of one's own only where that is allowed. */
export function ModelChoice({ config, canEdit, onSaved, short }: { config: AgentConfig; canEdit: boolean; onSaved: () => Promise<void> | void; short?: boolean }) {
  const t = useTranslations('Agents.setup.models');
  const td = useTranslations('Agents.setup.draft');
  const models = config.models ?? [];
  // What was chosen last: it may still wait in the draft.
  const next = config.draft?.model;
  const chosen = next ? ('id' in next ? next.id : null) : config.model_id;
  const ownModel = next ? ('name' in next ? next.name : undefined) : config.model_id ? undefined : config.model;
  const [picked, setPicked] = useState(chosen ?? models[0]?.id ?? '');
  const [own, setOwn] = useState(models.length === 0 || Boolean(config.has_key && !chosen));
  const [busy, setBusy] = useState(false);
  const mayOwn = config.own_key || Boolean(config.has_key && !config.model_id);

  const save = async () => {
    setBusy(true);
    try {
      const { draft } = await api<{ draft?: boolean }>('/api/ai/config', 'POST', { model_id: picked });
      await onSaved();
      toast.success(draft ? td('savedDraft') : t('saved'));
    } catch (err) {
      toast.error(errorText(err, t('failed')));
    } finally {
      setBusy(false);
    }
  };

  if (models.length === 0 && !mayOwn) return <p className="text-muted-foreground">{t('none')}</p>;
  return (
    <div className="space-y-4">
      {models.length > 0 && mayOwn ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('whose')}>
          <Button type="button" variant={own ? 'outline' : 'default'} aria-pressed={!own} onClick={() => setOwn(false)}>{t('ours')}</Button>
          <Button type="button" variant={own ? 'default' : 'outline'} aria-pressed={own} onClick={() => setOwn(true)}>{t('own')}</Button>
        </div>
      ) : null}
      {own ? <ConnectionForm config={{ ...config, model: ownModel }} canEdit={canEdit} onSaved={onSaved} short={short} /> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (picked && !busy) void save(); }}>
          <RadioGroup value={picked} onValueChange={(v) => setPicked(v as string)} disabled={!canEdit} aria-label={t('title')} className="gap-2">
            {models.map((m) => (
              <label key={m.id} className="border-border has-data-[checked]:border-primary has-data-[checked]:bg-primary/5 flex cursor-pointer items-start gap-3 rounded-lg border p-3">
                <RadioGroupItem value={m.id} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="text-foreground block font-medium">{m.name}</span>
                  {m.about ? <span className="text-muted-foreground block text-sm">{m.about}</span> : null}
                </span>
                {m.billed ? <span className="text-muted-foreground text-right text-xs tabular-nums">{t('rate', { read: rupees(m.price_read), wrote: rupees(m.price_wrote) })}</span> : null}
              </label>
            ))}
          </RadioGroup>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted-foreground max-w-[60ch]">{t(models.some((m) => m.billed) ? 'bill' : 'agencyKey')}</p>
            <Button type="submit" size="lg" disabled={!canEdit || busy || !picked || picked === chosen}>{busy ? <Loader2 className="animate-spin" /> : null}{t(config.configured ? 'save' : 'connect')}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
