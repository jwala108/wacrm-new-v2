'use client';

import { useEffect, useState } from 'react';
import { measureAudience, type AudienceConfig, type AudienceSize } from '@/lib/broadcast-audience';
import { nextFullHour, toLocalInput } from '@/lib/local-datetime';
import { phoneCountryOptions } from '@/lib/contacts/phone-country';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ArrowLeft, CalendarClock, Send, Loader2, Users, Save } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  onSend: (scheduledAt: Date | null) => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
  progress: number;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  onSend,
  onSaveDraft,
  onBack,
  isProcessing,
  progress,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const locale = useLocale();
  const [showConfirm, setShowConfirm] = useState(false);
  const [checked, setChecked] = useState(false);
  const [size, setSize] = useState<AudienceSize>({ reach: 0, optedOut: 0 });
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [laterAt, setLaterAt] = useState(() => toLocalInput(nextFullHour()));
  const [loadingReach, setLoadingReach] = useState(true);

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        setSize(
          (await measureAudience(createClient(), audience)) ?? { reach: 0, optedOut: 0 },
        );
      } catch {
        setSize({ reach: 0, optedOut: 0 });
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience]);

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'stages'
        ? t('scheduleSend.audienceStages')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : audience.type === 'csv'
          ? t('scheduleSend.audienceCsv')
          : audience.type === 'contacts'
            ? t('scheduleSend.audienceContacts')
          : t('scheduleSend.audienceField');

  const scheduledAt = when === 'later' && laterAt ? new Date(laterAt) : null;
  const whenText = scheduledAt?.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' });
  const canSend =
    Boolean(name.trim()) && !isProcessing && (when === 'now' || scheduledAt !== null);
  const sendLabel = t(when === 'later' ? 'scheduleSend.schedule' : 'scheduleSend.sendNow');
  const SendIcon = when === 'later' ? CalendarClock : Send;

  const countryLabel = audience.countryCode
    ? phoneCountryOptions(locale).find(
        (option) => option.callingCode === audience.countryCode,
      )?.label
    : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('scheduleSend.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      {/* Broadcast Name */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-foreground">{t('scheduleSend.broadcastName')}</label>
        <Input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t('scheduleSend.broadcastNamePlaceholder')}
          className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {/* Summary Card */}
      <div className="rounded-xl border border-border bg-card/50 p-4 space-y-3">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.summary')}</p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.template')}</p>
            <p className="text-foreground">{template.name}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.audience')}</p>
            <p className="text-foreground">{audienceLabel}</p>
            {countryLabel && (
              <p className="text-xs text-muted-foreground">{countryLabel}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.estimatedReach')}</p>
            <div className="flex items-center gap-1.5">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-primary" />
                  <p className="font-medium text-foreground">{size.reach.toLocaleString()}</p>
                </>
              )}
            </div>
            {!loadingReach && size.optedOut > 0 && (
              <p className="text-xs text-muted-foreground">
                {t('scheduleSend.optedOut', { count: size.optedOut })}
              </p>
            )}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.language')}</p>
            <p className="text-foreground">{template.language ?? 'en_US'}</p>
          </div>
        </div>
      </div>

      {/* When */}
      <div className="space-y-3 rounded-xl border border-border bg-card/50 p-4">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.when')}</p>
        <RadioGroup
          value={when}
          onValueChange={(value) => setWhen(value as 'now' | 'later')}
          className="gap-2"
        >
          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <RadioGroupItem value="now" />
            {t('scheduleSend.whenNow')}
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <RadioGroupItem value="later" />
            {t('scheduleSend.whenLater')}
          </label>
        </RadioGroup>
        {when === 'later' && (
          <div className="space-y-1.5 pl-6">
            <Input
              type="datetime-local"
              aria-label={t('scheduleSend.whenLater')}
              value={laterAt}
              onChange={(e) => setLaterAt(e.target.value)}
              className="w-60 border-border bg-muted text-foreground"
            />
            <p className="text-xs text-muted-foreground">{t('scheduleSend.whenHint')}</p>
          </div>
        )}
      </div>

      {/* Processing overlay */}
      {isProcessing && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <p className="text-sm font-medium text-foreground">{t('scheduleSend.preparing')}</p>
            </div>
            <span className="text-xs font-medium text-primary">{progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
          <DialogTrigger
            render={
              <Button
                disabled={!canSend}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              />
            }
          >
            <SendIcon className="h-4 w-4" />
            {sendLabel}
          </DialogTrigger>
          <DialogContent className="border-border bg-popover sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-popover-foreground">{t('scheduleSend.confirmTitle')}</DialogTitle>
              <DialogDescription className="text-muted-foreground">
                {t.rich(whenText ? 'scheduleSend.confirmDescLater' : 'scheduleSend.confirmDesc', {
                  count: size.reach,
                  template: template.name,
                  when: whenText ?? '',
                  b: (chunks) => (
                    <span className="font-medium text-popover-foreground">{chunks}</span>
                  ),
                })}
              </DialogDescription>
            </DialogHeader>
            {audience.type === 'contacts' && (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-popover-foreground">
                <Checkbox checked={checked} onCheckedChange={(on) => setChecked(on === true)} />
                {t('scheduleSend.checked')}
              </label>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                className="border-border text-muted-foreground"
              >
                {t('cancel')}
              </Button>
              <Button
                disabled={audience.type === 'contacts' && !checked}
                onClick={() => {
                  setShowConfirm(false);
                  onSend(scheduledAt);
                }}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <SendIcon className="h-4 w-4" />
                {sendLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </div>
    </div>
  );
}
