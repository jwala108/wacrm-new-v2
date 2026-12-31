'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

import { ModelChoice } from './model-choice';
import {
  Box,
  BoxHead,
  PanelFrame,
  api,
  errorText,
  type PanelProps,
} from './shared';

export function ConnectionPanel({ data, canEdit, onBack, reload }: PanelProps) {
  const t = useTranslations('Agents.setup');
  const [advanced, setAdvanced] = useState(false);
  return (
    <PanelFrame
      title={t('connection.title')}
      description={t('connection.description')}
      onBack={onBack}
      canEdit={canEdit}
    >
      <Box>
        <ModelChoice
          config={data.config}
          canEdit={canEdit}
          onSaved={reload}
        />
      </Box>
      <Box>
        <button
          type="button"
          aria-expanded={advanced}
          onClick={() => setAdvanced((v) => !v)}
          className="text-foreground focus-visible:ring-ring flex w-full items-center gap-2 rounded text-left font-semibold focus-visible:ring-2 focus-visible:outline-none"
        >
          <ChevronRight
            className={cn(
              'h-4 w-4 transition-transform',
              advanced && 'rotate-90'
            )}
          />
          {t('connection.advanced')}
        </button>
        {advanced && (
          <div className="mt-4 space-y-6">
            {data.config.model_id ? null : <SearchKey data={data} canEdit={canEdit} reload={reload} />}
            <RemoveConnection
              canEdit={canEdit}
              onRemoved={async () => {
                await reload();
                onBack();
              }}
            />
          </div>
        )}
      </Box>
    </PanelFrame>
  );
}

/** Optional OpenAI key that lets a very large knowledge base be searched by
 *  meaning. Saving one also indexes what is already there. */
function SearchKey({
  data,
  canEdit,
  reload,
}: Pick<PanelProps, 'data' | 'canEdit' | 'reload'>) {
  const t = useTranslations('Agents.setup');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const { config } = data;

  const save = async (value: string | null) => {
    setBusy(true);
    try {
      await api('/api/ai/config', 'POST', {
        provider: config.provider,
        base_url: config.base_url,
        model: config.model,
        embeddings_api_key: value,
      });
      if (value) await api('/api/ai/knowledge/reindex', 'POST');
      setKey('');
      await reload();
      toast.success(t('saved'));
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor="ai-search-key">{t('connection.searchKey')}</Label>
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <Input
          id="ai-search-key"
          type="password"
          autoComplete="off"
          value={key}
          disabled={!canEdit}
          placeholder={
            config.has_embeddings_key ? t('connection.keySaved') : 'sk-...'
          }
          onChange={(e) => setKey(e.target.value)}
          className="h-9"
        />
        <Button
          size="lg"
          disabled={!canEdit || busy || !key.trim()}
          onClick={() => void save(key.trim())}
        >
          {busy && <Loader2 className="animate-spin" />} {t('save')}
        </Button>
        {config.has_embeddings_key && (
          <Button
            variant="outline"
            size="lg"
            disabled={!canEdit || busy}
            onClick={() => void save(null)}
          >
            {t('remove')}
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">{t('connection.searchKeyHint')}</p>
    </div>
  );
}

function RemoveConnection({
  canEdit,
  onRemoved,
}: {
  canEdit: boolean;
  onRemoved: () => Promise<void>;
}) {
  const t = useTranslations('Agents.setup');
  const [asking, setAsking] = useState(false);
  const remove = async () => {
    try {
      await api('/api/ai/config', 'DELETE');
      await onRemoved();
    } catch (err) {
      toast.error(errorText(err, t('saveFailed')));
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="[&>div]:mb-0">
        <BoxHead
          title={t('connection.removeTitle')}
          hint={t('connection.removeHint')}
        />
      </div>
      <Button
        variant="destructive"
        size="lg"
        disabled={!canEdit}
        onClick={() => setAsking(true)}
      >
        {t('remove')}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('connection.removeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('connection.removeHint')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>
              {t('remove')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
