'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Ellipsis, Loader2, Pencil, Plus, RefreshCw, Search, Send, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Chip } from '@/components/drip/parts';
import { SendTestDialog } from '@/components/templates/send-test-dialog';
import { TemplateEditor, useFormWords } from '@/components/templates/template-editor';
import { PRICE, rejectionReason } from '@/components/templates/template-words';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { templateProblem } from '@/lib/drip/message';
import { fetchAccountTemplates } from '@/lib/settings/account-catalog';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { toEditorText } from '@/lib/whatsapp/template-blanks';
import { freeName } from '@/lib/whatsapp/template-checks';
import { formFrom, type TemplateForm } from '@/lib/whatsapp/template-form';
import { extractTemplateVariables, isNamedVariable } from '@/lib/whatsapp/template-validators';
import type { MessageTemplate } from '@/types';

const FILTERS = ['all', 'ready', 'checking', 'fix', 'draft'] as const;
type Filter = (typeof FILTERS)[number];

/** Where a template stands, as a person thinks of it. */
function standing(template: MessageTemplate): Exclude<Filter, 'all'> {
  switch (template.status) {
    case 'APPROVED':
      return 'ready';
    case 'REJECTED':
    case 'PAUSED':
    case 'DISABLED':
      return 'fix';
    case 'DRAFT':
    case undefined:
      return template.meta_template_id ? 'checking' : 'draft';
    default:
      return 'checking';
  }
}

const TONE = {
  ready: 'text-emerald-700 dark:text-emerald-400',
  checking: 'text-amber-700 dark:text-amber-400',
  fix: 'text-red-700 dark:text-red-400',
  draft: 'text-muted-foreground',
};

/** Its blanks and buttons are ones this editor can write back to Meta. */
function editable(template: MessageTemplate): boolean {
  return (
    template.category !== 'Authentication' &&
    !template.buttons?.some((b) => b.type === 'OTHER') &&
    !extractTemplateVariables(`${template.header_content ?? ''} ${template.body_text}`).some(isNamedVariable)
  );
}

const title = (template: MessageTemplate) => {
  const words = template.name.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type View =
  | { at: 'list' }
  | { at: 'edit'; template: MessageTemplate | null; start?: TemplateForm }
  | { at: 'sent'; template: MessageTemplate };

export function TemplateManager() {
  const t = useTranslations('Settings.templates');
  const words = useFormWords();
  const { user, accountId, loading: authLoading } = useAuth();
  const canEdit = useCan('edit-settings');

  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [view, setView] = useState<View>({ at: 'list' });
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [testing, setTesting] = useState<MessageTemplate | null>(null);
  const [toDelete, setToDelete] = useState<MessageTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    try {
      setTemplates(await fetchAccountTemplates(createClient(), accountId));
    } catch (err) {
      console.error('Failed to fetch templates:', err);
      toast.error(t('toastLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [accountId, t]);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !accountId) setLoading(false);
    else void load();
  }, [authLoading, user, accountId, load]);

  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return templates.filter(
      (template) =>
        (filter === 'all' || standing(template) === filter) &&
        (!wanted || `${title(template)} ${template.name} ${template.body_text}`.toLowerCase().includes(wanted)),
    );
  }, [templates, filter, query]);

  function open(next: View) {
    setView(next);
    window.scrollTo(0, 0);
  }

  function copy(template: MessageTemplate) {
    open({
      at: 'edit',
      template: null,
      start: {
        ...formFrom(template, words),
        name: freeName(template.name, new Set(templates.map((o) => o.name))),
        buttons: (template.buttons ?? []).filter((b) => b.type !== 'OTHER'),
      },
    });
  }

  async function handleSyncFromMeta() {
    setSyncing(true);
    try {
      const res = await fetch('/api/whatsapp/templates/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('toastSyncError'));
      toast.success(t('toastSyncCount', { total: data.total }));
      if (data.errors?.length > 0) {
        toast.error(t('toastSyncFailed', { preview: data.errors.slice(0, 3).map((e: { name: string }) => e.name).join(', ') }));
      }
      // `error` stays on the screen long enough to read.
      if (data.truncated) toast.error(t('toastSyncTruncated'), { duration: 10000 });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toastSyncError'));
    } finally {
      setSyncing(false);
    }
  }

  async function confirmDelete() {
    if (!toDelete || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/whatsapp/templates/${toDelete.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('toastDeleteError'));
      toast.success(t('toastDeleteSuccess'));
      setTemplates((prev) => prev.filter((o) => o.id !== toDelete.id));
      setToDelete(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toastDeleteError'));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  const backToList = async () => {
    await load();
    open({ at: 'list' });
  };

  if (view.at === 'edit') {
    return (
      <TemplateEditor
        template={view.template}
        start={view.start}
        templates={templates}
        onClose={() => void backToList()}
        onSent={(template) => {
          void load();
          open({ at: 'sent', template });
        }}
      />
    );
  }

  if (view.at === 'sent') return <Sent template={view.template} name={title(view.template)} onBack={() => void backToList()} />;

  const statusText = (template: MessageTemplate): [string, string?] => {
    switch (template.status) {
      case 'APPROVED':
        return [
          t('status.ready'),
          template.category === 'Authentication'
            ? t('kind.Authentication')
            : t('kindAndPrice', {
                kind: t(template.category === 'Utility' ? 'kindShort.Utility' : 'kindShort.Marketing'),
                price: PRICE[template.category],
              }),
        ];
      case 'REJECTED':
        return [t('status.rejected')];
      case 'PAUSED':
        return [t('status.paused')];
      case 'DISABLED':
        return [t('status.disabled')];
      case 'PENDING_DELETION':
        return [t('status.deleting')];
      default:
        return standing(template) === 'draft' ? [t('status.draft')] : [t('status.checking'), t('status.checkingText')];
    }
  };

  /** One line under the message when there is something to know. */
  const note = (template: MessageTemplate): { text: string; bad: boolean } | null => {
    if (template.status === 'REJECTED') return { text: rejectionReason(template.rejection_reason, t), bad: true };
    if (template.status === 'PAUSED') return { text: t('pausedText'), bad: true };
    if (template.status === 'DISABLED') return { text: t('disabledText'), bad: true };
    if (template.submission_error) return { text: t('notTaken', { reason: template.submission_error }), bad: true };
    if (template.category_asked === 'Utility' && template.category === 'Marketing') {
      return { text: t('madeMarketing', { price: PRICE.Marketing }), bad: false };
    }
    if (template.quality_score === 'RED' || template.quality_score === 'YELLOW') return { text: t('lowQuality'), bad: false };
    return null;
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">{t('title')}</h2>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => void handleSyncFromMeta()} disabled={syncing} title={t('syncTitle')}>
              <RefreshCw className={cn('size-4', syncing && 'animate-spin')} />
              {syncing ? t('syncing') : t('syncFromMeta')}
            </Button>
            <Button onClick={() => open({ at: 'edit', template: null })}>
              <Plus className="size-4" />
              {t('newTemplate')}
            </Button>
          </div>
        )}
      </div>

      {templates.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
          <p className="font-medium">{t('noTemplates')}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{t('createFirst')}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {FILTERS.map((key) => {
              const count = key === 'all' ? templates.length : templates.filter((o) => standing(o) === key).length;
              return (
                <Chip key={key} pressed={filter === key} onClick={() => setFilter(key)}>
                  {t(`filter.${key}`)} <span className="tabular-nums">{count}</span>
                </Chip>
              );
            })}
            <div className="relative w-full sm:ml-auto sm:w-60">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label={t('search')} placeholder={t('search')} className="h-9 pl-8" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>

          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {shown.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">{t('nothingHere')}</li>}
            {shown.map((template) => {
              const stand = standing(template);
              const [status, more] = statusText(template);
              const about = note(template);
              const canChange =
                canEdit && editable(template) && template.meta_template_id && ['APPROVED', 'REJECTED', 'PAUSED'].includes(template.status ?? '');
              const edit = () => open({ at: 'edit', template });
              return (
                <li key={template.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 p-4" data-testid="template-row">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="font-semibold">{title(template)}</p>
                    <p className="line-clamp-2 text-sm text-muted-foreground">{toEditorText(template, words.labels)}</p>
                    {about && (
                      <p className={cn('mt-1.5 text-sm', about.bad ? TONE.fix : TONE.checking)}>{about.text}</p>
                    )}
                  </div>
                  <div className="w-44 text-sm">
                    <p className={cn('font-semibold', TONE[stand])}>{status}</p>
                    {more && <p className="text-muted-foreground">{more}</p>}
                  </div>
                  {canEdit && (
                    <div className="ml-auto flex w-36 items-center justify-end gap-1">
                      {stand === 'draft' ? (
                        <Button variant="outline" onClick={edit}>
                          {t('continue')}
                        </Button>
                      ) : stand === 'fix' && canChange ? (
                        <Button variant="outline" onClick={edit}>
                          {t('fixIt')}
                        </Button>
                      ) : template.category !== 'Authentication' ? (
                        <Button variant="outline" onClick={() => copy(template)}>
                          <Copy className="size-4" />
                          {t('copy')}
                        </Button>
                      ) : null}
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={<Button variant="ghost" size="icon" aria-label={t('moreFor', { name: title(template) })} />}
                        >
                          <Ellipsis className="size-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          {templateProblem(template) === null && (
                            <DropdownMenuItem onClick={() => setTesting(template)}>
                              <Send className="size-4" />
                              {t('sendTest')}
                            </DropdownMenuItem>
                          )}
                          {canChange && stand === 'ready' && (
                            <DropdownMenuItem onClick={edit}>
                              <Pencil className="size-4" />
                              {t('edit')}
                            </DropdownMenuItem>
                          )}
                          {(stand === 'draft' || stand === 'fix') && (
                            <DropdownMenuItem onClick={() => copy(template)}>
                              <Copy className="size-4" />
                              {t('copy')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem variant="destructive" onClick={() => setToDelete(template)}>
                            <Trash2 className="size-4" />
                            {t('delete')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {testing && <SendTestDialog template={testing} onClose={() => setTesting(null)} />}

      <Dialog open={toDelete !== null} onOpenChange={(next) => !next && setToDelete(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('deleteDialogTitle')}</DialogTitle>
            <DialogDescription>
              {toDelete?.meta_template_id
                ? t('deleteMetaDesc', { name: title(toDelete) })
                : t('deleteLocalDesc', { name: toDelete ? title(toDelete) : '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)} disabled={deleting}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** What happens now, and what Meta made of the kind. */
function Sent({ template, name, onBack }: { template: MessageTemplate; name: string; onBack: () => void }) {
  const t = useTranslations('Settings.templates');
  const ready = template.status === 'APPROVED';
  const refused = template.status === 'REJECTED';
  const dearer = template.category_asked === 'Utility' && template.category === 'Marketing';
  const steps = [
    { title: t('sent.sent'), text: name, done: true },
    { title: t('sent.checking'), text: t('sent.checkingText'), done: ready || refused },
    refused
      ? { title: t('status.rejected'), text: rejectionReason(template.rejection_reason, t), done: false }
      : { title: t('status.ready'), text: ready ? '' : t('sent.readyText'), done: ready },
  ];
  return (
    <section className="mx-auto max-w-lg space-y-6 py-6">
      <h2 className="text-center text-2xl font-semibold tracking-tight">{ready ? t('sent.titleReady') : t('sent.title')}</h2>
      {dearer && (
        <p role="alert" className="rounded-xl bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200">
          {t('madeMarketing', { price: PRICE.Marketing })}
        </p>
      )}
      <ol className="space-y-0">
        {steps.map((step, i) => (
          <li key={i} className="relative pb-6 pl-9 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden className="absolute top-5 bottom-0 left-[9px] w-0.5 bg-border" />}
            <span
              aria-hidden
              className={cn(
                'absolute top-1 left-1 size-3 rounded-full border-2',
                step.done ? 'border-emerald-600 bg-emerald-600' : steps[i - 1]?.done ? 'border-primary bg-primary' : 'border-border bg-background',
              )}
            />
            <p className="font-semibold">{step.title}</p>
            {step.text && <p className="text-sm text-muted-foreground">{step.text}</p>}
          </li>
        ))}
      </ol>
      <Button className="h-11 w-full" onClick={onBack}>
        {t('back')}
      </Button>
    </section>
  );
}
