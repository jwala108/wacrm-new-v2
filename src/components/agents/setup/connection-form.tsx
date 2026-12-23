'use client';

import { useCallback, useState } from 'react';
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
import {
  AI_HOSTED_PRESETS,
  ALL_DEFAULT_MODELS,
  RETIRED_DEFAULT_MODELS,
  choiceFromConfig,
  configFromChoice,
  defaultModelFor,
  type AiProviderChoice,
} from '@/lib/ai/presets';

import { api, errorText, type AgentConfig } from './shared';

const CHOICES: AiProviderChoice[] = [
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'openai_compatible',
];

const KEY_PLACEHOLDER: Record<AiProviderChoice, string> = {
  openai: 'sk-...',
  anthropic: 'sk-ant-...',
  gemini: AI_HOSTED_PRESETS.gemini.keyPlaceholder,
  openrouter: AI_HOSTED_PRESETS.openrouter.keyPlaceholder,
  openai_compatible: '',
};

const KEY_PAGE: Partial<Record<AiProviderChoice, string>> = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/keys',
};

/** Product names stay as they are in every language; only "other" is ours. */
export function useProviderLabel() {
  const t = useTranslations('Agents.setup');
  return useCallback(
    (choice: AiProviderChoice): string =>
      ({
        openai: 'OpenAI',
        anthropic: 'Anthropic (Claude)',
        gemini: 'Google Gemini',
        openrouter: 'OpenRouter',
        openai_compatible: t('connection.other'),
      })[choice],
    [t]
  );
}

/** Provider, model and key. `short` leaves the model at its default. */
export function ConnectionForm({
  config,
  canEdit,
  onSaved,
  short = false,
}: {
  config: AgentConfig;
  canEdit: boolean;
  onSaved: () => Promise<void> | void;
  short?: boolean;
}) {
  const t = useTranslations('Agents.setup');
  const label = useProviderLabel();
  const savedChoice = config.provider
    ? choiceFromConfig(config.provider, config.base_url)
    : 'gemini';
  const [choice, setChoice] = useState<AiProviderChoice>(savedChoice);
  const [model, setModel] = useState(
    config.model && !RETIRED_DEFAULT_MODELS.includes(config.model)
      ? config.model
      : defaultModelFor(savedChoice)
  );
  const [baseUrl, setBaseUrl] = useState(
    savedChoice === 'openai_compatible' ? (config.base_url ?? '') : ''
  );
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);

  const isOther = choice === 'openai_compatible';
  // A stored key only belongs to the provider it was saved for.
  const hasStoredKey = Boolean(config.has_key) && choice === savedChoice;
  const ready =
    model.trim() !== '' &&
    (!isOther || baseUrl.trim() !== '') &&
    (apiKey.trim() !== '' || hasStoredKey);

  const pick = (next: AiProviderChoice) => {
    setChoice(next);
    if (model.trim() === '' || ALL_DEFAULT_MODELS.includes(model))
      setModel(defaultModelFor(next));
    setApiKey('');
  };

  const run = async (kind: 'test' | 'save') => {
    setBusy(kind);
    try {
      await api(kind === 'test' ? '/api/ai/test' : '/api/ai/config', 'POST', {
        ...configFromChoice(choice, baseUrl),
        model: model.trim(),
        api_key: apiKey.trim() || undefined,
      });
      if (kind === 'save') {
        setApiKey('');
        await onSaved();
      }
      toast.success(kind === 'test' ? t('connection.works') : t('saved'));
    } catch (err) {
      toast.error(
        errorText(
          err,
          kind === 'test' ? t('connection.failed') : t('saveFailed')
        )
      );
    } finally {
      setBusy(null);
    }
  };

  const showModel = !short || isOther;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && canEdit && !busy) void run('save');
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ai-provider">{t('connection.provider')}</Label>
          <Select
            value={choice}
            onValueChange={(v) => v && pick(v as AiProviderChoice)}
            disabled={!canEdit}
          >
            <SelectTrigger id="ai-provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CHOICES.map((c) => (
                <SelectItem key={c} value={c}>
                  {label(c)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {showModel && (
          <div className="space-y-1.5">
            <Label htmlFor="ai-model">{t('connection.model')}</Label>
            <Input
              id="ai-model"
              value={model}
              disabled={!canEdit}
              onChange={(e) => setModel(e.target.value)}
            />
          </div>
        )}
        {isOther && (
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ai-base-url">{t('connection.baseUrl')}</Label>
            <Input
              id="ai-base-url"
              value={baseUrl}
              disabled={!canEdit}
              autoComplete="off"
              placeholder="https://api.example.com/v1"
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>
        )}
        <div
          className={showModel ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}
        >
          <Label htmlFor="ai-key">{t('connection.key')}</Label>
          <Input
            id="ai-key"
            type="password"
            value={apiKey}
            disabled={!canEdit}
            autoComplete="off"
            placeholder={
              hasStoredKey ? t('connection.keySaved') : KEY_PLACEHOLDER[choice]
            }
            onChange={(e) => setApiKey(e.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">
          {KEY_PAGE[choice] && !hasStoredKey ? (
            <a
              href={KEY_PAGE[choice]}
              target="_blank"
              rel="noreferrer"
              className="text-primary hover:underline"
            >
              {t('connection.getKey', { provider: label(choice) })}
            </a>
          ) : (
            t('connection.encrypted')
          )}
        </p>
        <div className="flex gap-2">
          {!short && (
            <Button
              variant="outline"
              size="lg"
              disabled={!canEdit || !ready || busy !== null}
              onClick={() => void run('test')}
            >
              {busy === 'test' && <Loader2 className="animate-spin" />}{' '}
              {t('connection.test')}
            </Button>
          )}
          <Button
            type="submit"
            size="lg"
            disabled={!canEdit || !ready || busy !== null}
          >
            {busy === 'save' && <Loader2 className="animate-spin" />}{' '}
            {short ? t('connection.connect') : t('saveChanges')}
          </Button>
        </div>
      </div>
    </form>
  );
}
