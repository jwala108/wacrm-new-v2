'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import {
  READY_MADE_HANDOFF_MESSAGE,
  effectiveHandoffMessage,
  storedOrNull,
} from '@/lib/ai/instructions';
import type { AccountMember } from '@/types';

import {
  Box,
  BoxHead,
  PanelFrame,
  api,
  errorText,
  type PanelProps,
} from './shared';

/** A select item needs a value, so "nobody in particular" gets this one. */
const QUEUE = '__queue__';

export function HandoverPanel({ data, canEdit, onBack, reload }: PanelProps) {
  const t = useTranslations('Agents.setup');
  const { config } = data;
  const saved = {
    target: config.handoff_agent_id ?? QUEUE,
    max: String(config.auto_reply_max_per_conversation ?? 20),
    message: effectiveHandoffMessage(config.handoff_message),
  };
  const [target, setTarget] = useState(saved.target);
  const [max, setMax] = useState(saved.max);
  const [message, setMessage] = useState(saved.message);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [saving, setSaving] = useState(false);
  const drafts = Boolean(config.is_active && config.draft_enabled !== false);
  const changed =
    target !== saved.target ||
    max !== saved.max ||
    message.trim() !== saved.message.trim();
  const count = Number(max);
  const validMax = Number.isInteger(count) && count >= 1 && count <= 20;

  useEffect(() => {
    void fetchAccountMembers().then(setMembers);
  }, []);

  const send = async (change: Record<string, unknown>) => {
    setSaving(true);
    try {
      await api('/api/ai/config', 'PATCH', change);
      await reload();
      toast.success(t('saved'));
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PanelFrame
      title={t('handover.title')}
      description={t('handover.description')}
      canEdit={canEdit}
      onBack={() => {
        if (!changed || window.confirm(t('unsaved'))) onBack();
      }}
    >
      <Box className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="handover-to">{t('handover.to')}</Label>
            <Select
              value={target}
              onValueChange={(v) => v && setTarget(v)}
              disabled={!canEdit}
            >
              <SelectTrigger id="handover-to" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={QUEUE}>{t('handover.queue')}</SelectItem>
                {members.map((m) => (
                  <SelectItem key={m.user_id} value={m.user_id}>
                    {memberLabel(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="handover-max">{t('handover.after')}</Label>
            <Input
              id="handover-max"
              type="number"
              min={1}
              max={20}
              value={max}
              disabled={!canEdit}
              aria-invalid={!validMax}
              onChange={(e) => setMax(e.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              {t('handover.afterHint')}
            </p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="handover-message">{t('handover.message')}</Label>
          <Textarea
            id="handover-message"
            value={message}
            rows={2}
            maxLength={1000}
            disabled={!canEdit}
            onChange={(e) => setMessage(e.target.value)}
          />
        </div>
        <div className="flex justify-end">
          <Button
            size="lg"
            disabled={!canEdit || saving || !changed || !validMax}
            onClick={() =>
              void send({
                handoff_agent_id: target === QUEUE ? null : target,
                auto_reply_max_per_conversation: count,
                handoff_message: storedOrNull(
                  message,
                  READY_MADE_HANDOFF_MESSAGE
                ),
              })
            }
          >
            {saving && changed && <Loader2 className="animate-spin" />}{' '}
            {t('saveChanges')}
          </Button>
        </div>
      </Box>

      <Box className="flex items-center justify-between gap-4">
        <div className="[&>div]:mb-0">
          <BoxHead
            title={t('handover.drafts')}
            hint={t('handover.draftsHint')}
          />
        </div>
        <Switch
          checked={drafts}
          disabled={!canEdit || saving}
          aria-label={t('handover.drafts')}
          onCheckedChange={(next) => void send({ draft_enabled: next })}
        />
      </Box>
    </PanelFrame>
  );
}
