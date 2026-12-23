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
import { DEFAULT_PAUSE_HOURS, MAX_PAUSE_HOURS } from '@/lib/ai/defaults';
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

/** A whole number of hours the API accepts; 0 means never. */
function isHours(value: string): boolean {
  const hours = Number(value);
  return (
    value.trim() !== '' &&
    Number.isInteger(hours) &&
    hours >= 0 &&
    hours <= MAX_PAUSE_HOURS
  );
}

function HoursField({
  id,
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        max={MAX_PAUSE_HOURS}
        value={value}
        disabled={disabled}
        aria-invalid={!isHours(value)}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {hint}
      </p>
    </div>
  );
}

export function HandoverPanel({ data, canEdit, onBack, reload }: PanelProps) {
  const t = useTranslations('Agents.setup');
  const { config } = data;
  const saved = {
    target: config.handoff_agent_id ?? QUEUE,
    max: String(config.auto_reply_max_per_conversation ?? 20),
    message: effectiveHandoffMessage(config.handoff_message),
    resume: String(config.resume_after_hours ?? DEFAULT_PAUSE_HOURS),
    reset: String(config.reply_count_reset_hours ?? DEFAULT_PAUSE_HOURS),
  };
  const [target, setTarget] = useState(saved.target);
  const [max, setMax] = useState(saved.max);
  const [message, setMessage] = useState(saved.message);
  const [resume, setResume] = useState(saved.resume);
  const [reset, setReset] = useState(saved.reset);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [saving, setSaving] = useState(false);
  const drafts = Boolean(config.is_active && config.draft_enabled !== false);
  const changed =
    target !== saved.target ||
    max !== saved.max ||
    resume !== saved.resume ||
    reset !== saved.reset ||
    message.trim() !== saved.message.trim();
  const count = Number(max);
  const validMax = Number.isInteger(count) && count >= 1 && count <= 20;
  const valid = validMax && isHours(resume) && isHours(reset);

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
          <HoursField
            id="handover-resume"
            label={t('handover.resume')}
            hint={t('handover.resumeHint')}
            value={resume}
            disabled={!canEdit}
            onChange={setResume}
          />
          <HoursField
            id="handover-reset"
            label={t('handover.reset')}
            hint={t('handover.resetHint')}
            value={reset}
            disabled={!canEdit}
            onChange={setReset}
          />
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
            disabled={!canEdit || saving || !changed || !valid}
            onClick={() =>
              void send({
                handoff_agent_id: target === QUEUE ? null : target,
                auto_reply_max_per_conversation: count,
                resume_after_hours: Number(resume),
                reply_count_reset_hours: Number(reset),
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
