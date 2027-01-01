'use client';

import { Suspense, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFeature, useShows } from '@/hooks/use-view';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { CapiEventLog, Contact, Tag, ContactTag, LeadStage, MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Columns3,
  List,
  ListChecks,
  Search,
  Plus,
  Upload,
  MoreHorizontal,
  Pencil,
  Trash2,
  Loader2,
  Users,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Send,
  Download,
  BellOff,
  LayoutTemplate,
  MessageCircle,
} from 'lucide-react';
import { ContactForm } from '@/components/contacts/contact-form';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import { ImportModal } from '@/components/contacts/import-modal';
import { LeadBoard } from '@/components/contacts/lead-board';
import { LeadStageCell } from '@/components/contacts/lead-stage-cell';
import { LeadSourceIcon } from '@/components/contacts/lead-source-icon';
import {
  AddedCell,
  LastCell,
  TaskCell,
} from '@/components/contacts/contact-cells';
import { ColumnChooser, useColumns } from '@/components/contacts/contact-columns';
import type { Column } from '@/lib/contacts/columns';
import { EventTick, type TickEvent } from '@/components/contacts/event-tick';
import { FilterButton, FilterChips, QuickViews, useFormFilters, type ViewCounts } from '@/components/contacts/lead-filters-bar';
import { latestEventByContact } from '@/lib/capi/status-label';
import { stuckFor, type ContactChat } from '@/lib/contacts/contact-list';
import { addedRange } from '@/lib/contacts/added-range';
import {
  EMPTY_LEAD_FILTERS,
  SORTS,
  filterRpcArgs,
  filtersToJson,
  hasAnyLeadFilter,
  nextSort,
  type LeadFilters,
  type Sort,
} from '@/lib/contacts/lead-filters';
import { TrashDialog } from '@/components/contacts/trash-dialog';
import { LeadScoreBadge } from '@/components/leads/lead-score';
import { TransferDialog } from '@/components/leads/transfer-dialog';
import { TaskDialog } from '@/components/tasks/task-dialog';
import { AfterCallDialog } from '@/components/inbox/after-call-dialog';
import { CallButton } from '@/components/inbox/call-button';
import { PipelinesView } from '@/components/pipelines/pipelines-view';
import { TemplatePicker, type TemplateSendValues } from '@/components/inbox/template-picker';
import { sendContactTemplate } from '@/lib/inbox/contact-template-send';
import { memberName, shortNames, useMembers } from '@/hooks/use-members';
import { useAuth } from '@/hooks/use-auth';
import { usePhone } from '@/hooks/use-media-query';
import { HeaderActions } from '@/components/layout/header-actions';
import { ContactPhoneRow } from '@/components/contacts/contact-phone-row';
import { CustomFieldsManager } from '@/components/contacts/custom-fields-manager';
import { useCan } from '@/hooks/use-can';
import { GatedButton } from '@/components/ui/gated-button';
import { useLocale, useTranslations } from 'next-intl';
import { pageAfterShrink } from '@/lib/contacts/page-bounds';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import { saveChosenContacts } from '@/lib/broadcast-audience';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 25;

interface Row {
  contact: Contact;
  chat: ContactChat;
}

/** On a phone only the columns that fit show. */
const ON_PHONE: readonly Column[] = ['added', 'name', 'source', 'stage', 'last'];
const wide = (column: Column) => !ON_PHONE.includes(column) && 'hidden md:table-cell';

type ShownEvent = TickEvent & Pick<CapiEventLog, 'contact_id' | 'created_at'>;

// `useSearchParams` needs a Suspense boundary in a production build.
export default function ContactsPage() {
  return (
    <Suspense fallback={null}>
      <Contacts />
    </Suspense>
  );
}

function Contacts() {
  const t = useTranslations('Contacts.page');
  const locale = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const shows = useShows();
  const dealsOn = useFeature('deals');
  const view = params.get('view') === 'board' && shows('contacts.board') ? 'board' : 'list';
  const deals = view === 'board' && params.get('pipeline') !== null && dealsOn;
  const tGate = useTranslations('GatedButton');
  const tLead = useTranslations('LeadStages');
  const supabase = createClient();
  const canEdit = useCan('send-messages');
  // Owner and admin; also the ones who may delete.
  const canEditSettings = useCan('edit-settings');
  const canExport = useCan('export') && shows('contacts.export');
  const canTransfer = useCan('transfer') && shows('contacts.transfer');
  const canBroadcast = useCan('campaigns') && shows('contacts.template');
  const canImport = canEdit && shows('contacts.import');
  const canFields = canEditSettings && shows('contacts.fields');
  const canTrash = canEditSettings && shows('contacts.trash');
  const { user, accountId } = useAuth();
  const userId = user?.id ?? '';
  const members = useMembers();
  const ownerNames = useMemo(() => shortNames(members), [members]);

  const [rows, setRows] = useState<Row[]>([]);
  const [tagIds, setTagIds] = useState<Map<string, string[]>>(new Map());
  const [events, setEvents] = useState<Map<string, ShownEvent>>(new Map());
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [viewCounts, setViewCounts] = useState<ViewCounts>({});
  const [leadFilters, setLeadFilters] = useState<LeadFilters>(() =>
    params.get('show') === 'stopped' ? { ...EMPTY_LEAD_FILTERS, optedOut: true } : EMPTY_LEAD_FILTERS);
  const formFilters = useFormFilters();
  const [sort, setSort] = useState<Sort>({ by: 'added', desc: true });
  const columns = useColumns();
  const shownColumns = columns.order.filter((c) => columns.allowed(c) && !columns.hidden.includes(c));

  // Modals
  const [formOpen, setFormOpen] = useState(params.get('new') === '1');
  const phone = usePhone();
  const [choosing, setChoosing] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [taskFor, setTaskFor] = useState<string | null>(null);
  const [calling, setCalling] = useState<Contact | null>(null);
  const [templateFor, setTemplateFor] = useState<string | null>(null);

  // Bulk selection (page-scoped — only the loaded rows are selectable)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkSending, setBulkSending] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [tags, setTags] = useState<Tag[]>([]);
  const [leadStages, setLeadStages] = useState<LeadStage[]>([]);

  // Guards against out-of-order fetch responses: each fetchContacts run
  // claims a sequence number and only the latest is allowed to commit its
  // results. Without this, rapidly toggling filters could let a slower
  // earlier request resolve last and render stale rows.
  const fetchSeq = useRef(0);
  const [boardVersion, setBoardVersion] = useState(0);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*').order('name');
    if (data) {
      setTags(data);
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      setLeadFilters((prev) => {
        const pruned = prev.tagIds.filter((id) => data.some((tag) => tag.id === id));
        return pruned.length === prev.tagIds.length ? prev : { ...prev, tagIds: pruned };
      });
    }
  }, [supabase]);

  const fetchLeadStages = useCallback(async () => {
    const { data } = await supabase.from('lead_stages').select('*').order('position');
    setLeadStages((data as LeadStage[] | null) ?? []);
  }, [supabase]);

  const fetchCounts = useCallback(async () => {
    const views = { waiting: { p_waiting: true }, check_source: { p_meta_status: 'check_source' }, meta_failed: { p_meta_status: 'failed' }, opted_out: { p_opted_out: true } };
    const counts = await Promise.all(Object.entries(views).map(async ([view, args]) => {
      const { data } = await supabase.rpc('list_contacts', { ...args, p_limit: 1 });
      return [view, Number(data?.[0]?.total_count ?? 0)];
    }));
    setViewCounts(Object.fromEntries(counts) as ViewCounts);
  }, [supabase]);

  /** `live`: somebody else changed a lead, so the page is not disturbed. */
  const fetchContacts = useCallback(async (live = false) => {
    const seq = ++fetchSeq.current;
    if (!live) {
      setLoading(true);
      // The visible rows are about to change — drop any selection that
      // referred to the old page/search results so the bulk bar can't
      // act on rows the user can no longer see.
      setSelected(new Set());
    }

    const { data, error } = await supabase.rpc('list_contacts', {
      ...filterRpcArgs(leadFilters, search, userId),
      p_sort: sort.by,
      p_desc: sort.desc,
      p_limit: PAGE_SIZE,
      p_offset: page * PAGE_SIZE,
    });
    if (seq !== fetchSeq.current) return; // superseded by a newer fetch
    if (error) {
      toast.error(t('toastFailedLoad'));
      setLoading(false);
      return;
    }
    const found = (data ?? []) as (Row & { total_count: number })[];
    const count = Number(found[0]?.total_count ?? 0);
    setTotalCount(count);

    // An empty page past the first has no total: step back.
    const boundedPage = pageAfterShrink(page, count, PAGE_SIZE, found.length > 0);
    if (found.length === 0 && boundedPage !== page) {
      setPage(boundedPage);
      return;
    }

    const contactIds = found.map((r) => r.contact.id);
    const [{ data: contactTags }, { data: eventRows }] =
      contactIds.length > 0
        ? await Promise.all([
            supabase.from('contact_tags').select('contact_id, tag_id').in('contact_id', contactIds),
            supabase
              .from('capi_events_log')
              .select('contact_id, event_name, platform, status, value, currency, error_message, created_at')
              .in('contact_id', contactIds)
              .order('created_at', { ascending: false })
              .limit(PAGE_SIZE * 10),
          ])
        : [{ data: [] }, { data: [] }];
    if (seq !== fetchSeq.current) return; // superseded by a newer fetch

    const byContact = new Map<string, string[]>();
    contactTags?.forEach((ct) => {
      byContact.set(ct.contact_id, [...(byContact.get(ct.contact_id) ?? []), ct.tag_id]);
    });
    const log = (eventRows ?? []) as ShownEvent[];
    setTagIds(byContact);
    setEvents(new Map([...latestEventByContact(log)].map(([id, i]) => [id, log[i]])));
    setRows(found);
    if (live) setSelected((prev) => new Set(contactIds.filter((id) => prev.has(id))));
    setNow(Date.now());
    setLoading(false);
  }, [supabase, page, search, leadFilters, sort, userId, t]);

  const refresh = useCallback(() => {
    void fetchContacts();
    void fetchCounts();
    setBoardVersion((v) => v + 1);
  }, [fetchContacts, fetchCounts]);

  // A lead that a colleague, the AI or the other view moved shows by itself.
  const onLive = useRef(() => {});
  useEffect(() => {
    onLive.current = () => {
      void fetchContacts(true);
      void fetchCounts();
      setBoardVersion((v) => v + 1);
    };
  }, [fetchContacts, fetchCounts]);
  useEffect(() => {
    if (!accountId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase
      .channel('contacts-page')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'contacts', filter: `account_id=eq.${accountId}` },
        () => {
          // An import changes hundreds at once.
          clearTimeout(timer);
          timer = setTimeout(() => onLive.current(), 800);
        },
      )
      .subscribe();
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [supabase, accountId]);

  // Load-once-on-mount-ish data fetches. Each setter inside runs
  // inside an async promise completion (Supabase await), not
  // synchronously in the effect body, so the cascade the lint rule
  // warns about doesn't apply here.
  useEffect(() => {
    fetchTags();
    fetchLeadStages();
    fetchCounts();
  }, [fetchTags, fetchLeadStages, fetchCounts]);

  useEffect(() => {
    // "My leads" needs to know who is looking.
    if (userId) fetchContacts();
  }, [fetchContacts, userId]);

  // The Meta event goes out in the background after a stage change, so
  // refresh the page shortly after to show its result.
  function handleStageChanged(contactId: string, stageId: string) {
    setRows((prev) =>
      prev.map((r) =>
        r.contact.id === contactId
          ? {
              ...r,
              contact: {
                ...r.contact,
                lead_stage_id: stageId,
                lead_stage_changed_at: new Date().toISOString(),
              },
            }
          : r,
      ),
    );
    setTimeout(refresh, 2500);
  }

  function show(next: 'list' | 'board', pipeline: string | null = null) {
    const query = new URLSearchParams();
    if (next === 'board') query.set('view', next);
    if (pipeline) query.set('pipeline', pipeline);
    router.replace(`/contacts${query.size ? `?${query}` : ''}`, { scroll: false });
  }

  function openAddForm() {
    setEditContact(null);
    setEditContactTags([]);
    setFormOpen(true);
  }

  async function openEditForm(contact: Contact) {
    const { data } = await supabase
      .from('contact_tags')
      .select('*')
      .eq('contact_id', contact.id);
    setEditContact(contact);
    setEditContactTags(data ?? []);
    setFormOpen(true);
  }

  function openDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  function confirmDelete(contact: Contact) {
    setDeleteTarget(contact);
    setDeleteConfirmOpen(true);
  }

  async function sendFirstTemplate(template: MessageTemplate, values: TemplateSendValues) {
    if (!templateFor) return;
    const toastId = toast.loading(t('sending'));
    const result = await sendContactTemplate(templateFor, template, values).catch(() => null);
    if (!result?.ok) {
      toast.error(t('sendFailed', { reason: result?.reason ?? t('networkError') }), { id: toastId });
      return;
    }
    toast.success(t('sent'), { id: toastId });
    if (result.conversationId) router.push(`/inbox?c=${result.conversationId}`);
    else refresh();
  }

  function sendTemplateToSelected() {
    saveChosenContacts([...selected]);
    router.push('/broadcasts/new?to=chosen');
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);

    const { error } = await supabase.rpc('trash_contacts', {
      p_contact_ids: [deleteTarget.id],
    });

    if (error) {
      toast.error(t('toastFailedDelete'));
    } else {
      toast.success(t('toastDeleted'));
      refresh();
    }

    setDeleting(false);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }

  const allOnPageSelected =
    rows.length > 0 && rows.every((r) => selected.has(r.contact.id));
  const someOnPageSelected = rows.some((r) => selected.has(r.contact.id));

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        rows.forEach((r) => next.delete(r.contact.id));
      } else {
        rows.forEach((r) => next.add(r.contact.id));
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setDeleting(true);

    const { error } = await supabase.rpc('trash_contacts', { p_contact_ids: ids });

    if (error) {
      toast.error(t('toastBulkFailedDelete'));
    } else {
      toast.success(t('toastBulkDeleted', { count: ids.length }));
      setSelected(new Set());
      refresh();
    }

    setDeleting(false);
    setBulkDeleteOpen(false);
  }

  async function handleExport() {
    setExporting(true);
    try {
      const { from, before } = addedRange(leadFilters.added);
      const res = await fetch('/api/contacts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: filtersToJson(leadFilters), search, from, before }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `contacts-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t('exportFailed'));
    } finally {
      setExporting(false);
    }
  }

  async function handleBulkSendToMeta() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!window.confirm(t('sendToMetaConfirm', { count: ids.length }))) return;
    setBulkSending(true);
    try {
      const res = await fetch('/api/capi/events/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_ids: ids }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        results?: Record<string, number>;
      };
      if (!res.ok || !json.results) throw new Error(json.error ?? t('sendToMetaFailed'));
      const r = json.results;
      if (r.disabled) {
        toast.error(t('sendToMetaDisabled'));
      } else {
        const skipped = (r.no_event ?? 0) + (r.skipped_no_clid ?? 0) + (r.duplicate ?? 0) + (r.needs_value ?? 0);
        const summary = t('sendToMetaResult', {
          sent: r.sent ?? 0,
          failed: r.failed ?? 0,
          skipped,
        });
        if (r.failed) toast.warning(summary);
        else toast.success(summary);
        if (r.needs_value) toast.warning(tLead('amountMissing', { count: r.needs_value }));
      }
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('sendToMetaFailed'));
    } finally {
      setBulkSending(false);
    }
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const hasNext = page < totalPages - 1;
  const hasPrev = page > 0;
  const hasActiveFilters = search.trim().length > 0 || hasAnyLeadFilter(leadFilters);

  // The result set shrinks or grows, so page N may no longer be valid.
  function applyLeadFilters(next: LeadFilters) {
    setLeadFilters(next);
    setPage(0);
  }

  const filterProps = { filters: leadFilters, stages: leadStages, tags, members, from: formFilters, onChange: applyLeadFilters };

  /** The heading of a column; one that can be sorted is a button. */
  function head(column: Column) {
    const label = t(`tableColumns.${column}`);
    const key = SORTS.find((k) => k === column);
    const Arrow = sort.desc ? ArrowDown : ArrowUp;
    return (
      <TableHead
        key={column}
        aria-sort={key === sort.by ? (sort.desc ? 'descending' : 'ascending') : undefined}
        className={cn('text-xs text-muted-foreground', wide(column))}
      >
        {key ? (
          <button
            type="button"
            onClick={() => {
              setSort(nextSort(sort, key));
              setPage(0);
            }}
            className="-mx-1 inline-flex h-7 items-center gap-1 rounded px-1 hover:text-foreground"
          >
            {label}
            <Arrow className={cn('size-3', key === sort.by ? 'text-foreground' : 'invisible')} aria-hidden />
          </button>
        ) : (
          label
        )}
      </TableHead>
    );
  }

  function contactRow({ contact, chat }: Row) {
    const stage = leadStages.find((s) => s.id === contact.lead_stage_id);
    const stuck = stuckFor(contact, stage, now, locale);
    const itsTags = (tagIds.get(contact.id) ?? []).flatMap((id) => tags.find((tag) => tag.id === id) ?? []);
    const name = contact.name || contactHandle(contact);
    const cells: Record<Column, { content: ReactNode; className?: string }> = {
      added: { content: <AddedCell at={contact.created_at} now={now} /> },
      name: {
        className: 'max-w-52 font-semibold',
        content: (
          <span className="flex items-center gap-1.5">
            <button
              type="button"
              title={chat.last_at ? undefined : t('neverContacted')}
              className={cn('truncate', chat.last_at ? 'text-foreground' : 'text-red-400')}
            >
              {name}
            </button>
            {contact.opted_out_at && (
              <BellOff role="img" aria-label={t('optedOut')} className="size-3.5 shrink-0">
                <title>{`${t('optedOut')}. ${t('optedOutHint')}`}</title>
              </BellOff>
            )}
          </span>
        ),
      },
      phone: { content: contact.phone, className: 'tabular-nums' },
      email: { content: contact.email, className: 'max-w-48 truncate' },
      company: { content: contact.company, className: 'max-w-40 truncate' },
      tags: {
        content: (
          <span className="flex gap-1" title={itsTags.map((tag) => tag.name).join(', ')}>
            {itsTags.slice(0, 2).map((tag) => (
              <span
                key={tag.id}
                className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{ backgroundColor: tag.color + '20', color: tag.color }}
              >
                {tag.name}
              </span>
            ))}
            {itsTags.length > 2 && <span className="text-xs">+{itsTags.length - 2}</span>}
          </span>
        ),
      },
      source: { content: <LeadSourceIcon source={contact.lead_source ?? 'manual'} maybeAd={Boolean(contact.source_hint)} /> },
      stage: {
        content: (
          <span className="inline-flex items-center gap-2">
            <LeadStageCell
              contactId={contact.id}
              stageId={contact.lead_stage_id ?? null}
              stages={leadStages}
              canEdit={canEdit}
              onChanged={handleStageChanged}
            />
            {stuck && (
              <span title={t('stuck', { time: stuck })} className="text-xs font-semibold text-orange-400">
                {stuck}
              </span>
            )}
          </span>
        ),
      },
      score: {
        content: (
          <span onClick={(e) => e.stopPropagation()}>
            <LeadScoreBadge
              contactId={contact.id}
              score={chat.score}
              isCustomer={stage?.meta_event === 'Purchase'}
              canEdit={canEdit}
              onChanged={refresh}
              className="-ml-1"
              emptyClassName="md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:aria-expanded:opacity-100"
            />
          </span>
        ),
      },
      last: { content: <LastCell chat={chat} now={now} /> },
      event: { content: <EventTick event={events.get(contact.id)} lead={contact} /> },
      owner: {
        className: 'whitespace-nowrap',
        content: contact.owner_id && (
          <span title={memberName(members.find((m) => m.user_id === contact.owner_id))}>
            {ownerNames.get(contact.owner_id)}
          </span>
        ),
      },
      task: {
        content: (
          <TaskCell
            dueAt={chat.next_at ?? null}
            now={now}
            onAdd={canEdit ? () => setTaskFor(contact.id) : undefined}
          />
        ),
      },
    };
    const iconButton = 'size-8 border-0 text-muted-foreground hover:bg-muted hover:text-foreground';
    return (
      <TableRow
        key={contact.id}
        className="group h-12 cursor-pointer [&>td>*]:align-middle border-border text-muted-foreground hover:bg-muted/50"
        onClick={() => openDetail(contact.id)}
      >
        <TableCell onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={selected.has(contact.id)}
            onCheckedChange={() => toggleSelect(contact.id)}
            aria-label={t('selectContact', { name })}
          />
        </TableCell>
        {shownColumns.map((column) => (
          <TableCell key={column} className={cn(cells[column].className, wide(column))}>
            {cells[column].content}
          </TableCell>
        ))}
        <TableCell className="w-0" onClick={(e) => e.stopPropagation()}>
          <span className="flex items-center justify-end">
            {chat.id ? (
              <Link
                href={`/inbox?c=${chat.id}`}
                aria-label={t('messageName', { name })}
                title={t('messageName', { name })}
                className={cn('inline-flex shrink-0 items-center justify-center rounded-full', iconButton)}
              >
                <MessageCircle className="size-4" />
              </Link>
            ) : canEdit ? (
              <button
                type="button"
                onClick={() => setTemplateFor(contact.id)}
                aria-label={t('messageName', { name })}
                title={t('messageName', { name })}
                className={cn('inline-flex shrink-0 items-center justify-center rounded-full', iconButton)}
              >
                <MessageCircle className="size-4" />
              </button>
            ) : null}
            <CallButton contact={contact} name={name} onCall={canEdit ? setCalling : undefined} className={iconButton} />
            {canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('moreFor', { name })}
                      className="text-muted-foreground hover:text-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:aria-expanded:opacity-100"
                    />
                  }
                >
                  <MoreHorizontal className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => void openEditForm(contact)}>
                    <Pencil className="size-4" />
                    {t('editAction')}
                  </DropdownMenuItem>
                  {canEditSettings && (
                    <>
                      <DropdownMenuSeparator className="bg-border" />
                      <DropdownMenuItem variant="destructive" onClick={() => confirmDelete(contact)}>
                        <Trash2 className="size-4" />
                        {t('deleteAction')}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </span>
        </TableCell>
      </TableRow>
    );
  }

  return (
    <div className="space-y-4 max-lg:space-y-3">
      <HeaderActions>
        <GatedButton size="icon" canAct={canEdit} gateReason={tGate('reasons.addOrImportContacts')} aria-label={t('addContactBtn')} onClick={openAddForm} className="size-10 rounded-full">
          <Plus className="size-5" />
        </GatedButton>
      </HeaderActions>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-[15px] text-muted-foreground tabular-nums lg:hidden">{t('leadCount', { count: totalCount })}</p>
        <h1 className="max-lg:hidden flex items-baseline gap-2.5 text-2xl font-bold text-foreground">
          {t('title')}
          <span className="text-base font-normal text-muted-foreground tabular-nums">
            {totalCount.toLocaleString(locale)}
          </span>
        </h1>
        <div className="flex items-center gap-2">
          {shows('contacts.board') && <div role="group" aria-label={t('showAs')} className="flex rounded-lg bg-muted p-0.5">
            {([['list', List], ['board', Columns3]] as const).map(([key, Icon]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => show(key)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  view === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t(key)}</span>
                <span className="sr-only sm:hidden">{t(key)}</span>
              </button>
            ))}
          </div>}
          {(canImport || canExport || canFields || canTrash || (phone && view === 'list')) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={t('more')}
                    className="border-border text-muted-foreground hover:bg-muted"
                  />
                }
              >
                {exporting ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {phone && view === 'list' && (
                  <DropdownMenuItem onClick={() => { setChoosing(!choosing); setSelected(new Set()); }}>
                    <ListChecks className="size-4" />
                    {t(choosing ? 'clearSelection' : 'choose')}
                  </DropdownMenuItem>
                )}
                {canImport && (
                  <DropdownMenuItem onClick={() => setImportOpen(true)}>
                    <Upload className="size-4" />
                    {t('importBtn')}
                  </DropdownMenuItem>
                )}
                {canExport && (
                  <DropdownMenuItem
                    onClick={() => void handleExport()}
                    disabled={exporting || totalCount === 0}
                    title={hasActiveFilters ? t('exportFiltered') : t('exportAll')}
                  >
                    <Download className="size-4" />
                    {t('exportBtn')}
                  </DropdownMenuItem>
                )}
                {canFields && (
                  <DropdownMenuItem onClick={() => setCustomFieldsOpen(true)}>
                    <SlidersHorizontal className="size-4" />
                    {t('customFieldsBtn')}
                  </DropdownMenuItem>
                )}
                {canTrash && (
                  <DropdownMenuItem onClick={() => setTrashOpen(true)}>
                    <Trash2 className="size-4" />
                    {t('trashBtn')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <GatedButton
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={openAddForm}
            className="max-lg:hidden bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Plus className="size-4" />
            {t('addContactBtn')}
          </GatedButton>
        </div>
      </div>

      {/* A pipeline shows deals, which these filters do not know. */}
      {!deals && <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <QuickViews
          filters={leadFilters}
          stages={leadStages}
          canSave={canEdit}
          counts={viewCounts}
          onApply={applyLeadFilters}
        />
        <div className="flex shrink-0 items-center gap-2">
          <div className="relative min-w-0 flex-1 xl:w-64">
            <Search className="absolute left-2.5 max-lg:left-3.5 max-lg:size-4.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              aria-label={t('searchPlaceholder')}
              placeholder={t('searchPlaceholder')}
              className="max-lg:h-11 max-lg:rounded-full max-lg:bg-muted max-lg:border-transparent max-lg:pl-10 pl-8 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <FilterButton {...filterProps} />
          {view === 'list' && !phone && <ColumnChooser {...columns} canMove={canEditSettings} />}
        </div>
      </div>}

      {!deals && <FilterChips {...filterProps} />}

      {view === 'board' && (
        <PipelinesView
          pipeline={params.get('pipeline')}
          onPipeline={(id) => show('board', id)}
          leadBoard={
            userId ? (
              <LeadBoard
                stages={leadStages}
                args={filterRpcArgs(leadFilters, search, userId)}
                sort={sort}
                version={boardVersion}
                canEdit={canEdit}
                ownerNames={ownerNames}
                onOpen={openDetail}
                onChanged={refresh}
              />
            ) : null
          }
        />
      )}

      {/* Bulk action bar */}
      {view === 'list' && selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border bg-muted/40 px-4 py-2">
          <p className="text-sm text-foreground">
            {t('selectedCount', { count: selected.size })}
            <button
              type="button"
              onClick={() => { setSelected(new Set()); setChoosing(false); }}
              className="ml-3 text-muted-foreground hover:text-foreground"
            >
              {t('clearSelection')}
            </button>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {canBroadcast && (
              <Button variant="outline" size="sm" onClick={sendTemplateToSelected}>
                <LayoutTemplate className="size-4" />
                {t('sendTemplate')}
              </Button>
            )}
            {canTransfer && (
              <Button variant="outline" size="sm" onClick={() => setTransferOpen(true)}>
                <ArrowLeftRight className="size-4" />
                {t('transfer')}
              </Button>
            )}
            {leadStages.length > 0 && shows('contacts.event') && (
              <GatedButton
                variant="outline"
                size="sm"
                canAct={canEdit}
                gateReason={tGate('reasons.sendMessages')}
                onClick={handleBulkSendToMeta}
                disabled={bulkSending}
              >
                {bulkSending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                {t('sendEvent')}
              </GatedButton>
            )}
            <GatedButton
              variant="destructive"
              size="sm"
              canAct={canEditSettings}
              gateReason={tGate('reasons.deleteContacts')}
              onClick={() => setBulkDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              {t('deleteBtn')}
            </GatedButton>
          </div>
        </div>
      )}

      {view === 'list' && phone && (
        <div aria-busy={loading} className={cn('-mx-4 sm:-mx-6', loading && 'opacity-60')} data-testid="contact-rows">
          {rows.map(({ contact, chat }) => (
            <ContactPhoneRow
              key={contact.id}
              contact={contact}
              chat={chat}
              stage={leadStages.find((s) => s.id === contact.lead_stage_id)}
              now={now}
              checked={choosing ? selected.has(contact.id) : undefined}
              allowed={columns.allowed}
              score={chat.score && <LeadScoreBadge contactId={contact.id} score={chat.score} isCustomer={leadStages.find((s) => s.id === contact.lead_stage_id)?.meta_event === 'Purchase'} canEdit={false} onChanged={refresh} />}
              onOpen={() => (choosing ? toggleSelect(contact.id) : openDetail(contact.id))}
            />
          ))}
          {rows.length === 0 && (
            <p className="py-16 text-center text-[15px] text-muted-foreground">{t(loading ? 'loading' : hasActiveFilters ? 'noContactsMatch' : 'noContactsYet')}</p>
          )}
        </div>
      )}

      {/* Table */}
      {view === 'list' && !phone && <div className="overflow-hidden rounded-lg border border-border bg-card">
        <Table aria-busy={loading}>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="w-10">
                <Checkbox
                  checked={allOnPageSelected}
                  indeterminate={!allOnPageSelected && someOnPageSelected}
                  onCheckedChange={toggleSelectAll}
                  disabled={rows.length === 0}
                  aria-label={t('selectAllOnPage')}
                />
              </TableHead>
              {shownColumns.map(head)}
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody className={cn(loading && 'opacity-60')}>
            {rows.length > 0 ? (
              rows.map(contactRow)
            ) : loading ? (
              <TableRow className="border-border">
                <TableCell colSpan={14} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <p className="text-sm text-muted-foreground">{t('loading')}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              <TableRow className="border-border">
                <TableCell colSpan={14} className="text-center py-12">
                  <div className="flex flex-col items-center gap-2">
                    <Users className="size-8 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">
                      {hasActiveFilters ? t('noContactsMatch') : t('noContactsYet')}
                    </p>
                    {!hasActiveFilters && (
                      <GatedButton
                        canAct={canEdit}
                        gateReason={tGate('reasons.addOrImportContacts')}
                        variant="outline"
                        size="sm"
                        onClick={openAddForm}
                        className="mt-2 border-border text-muted-foreground hover:bg-muted"
                      >
                        <Plus className="size-3.5" />
                        {t('addFirstContact')}
                      </GatedButton>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>}

      {/* Pagination */}
      {view === 'list' && totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            {t('showingPagination', {
              start: page * PAGE_SIZE + 1,
              end: Math.min((page + 1) * PAGE_SIZE, totalCount),
              total: totalCount
            })}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              disabled={!hasPrev}
              onClick={() => setPage((p) => p - 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="text-xs text-muted-foreground px-2">
              {t('pageCount', { page: page + 1, total: totalPages })}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
              className="border-border text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Contact Form Dialog */}
      <ContactForm
        open={formOpen}
        onOpenChange={setFormOpen}
        contact={editContact}
        contactTags={editContactTags}
        onSaved={() => {
          refresh();
          fetchTags();
        }}
        onViewExisting={(id) => {
          setFormOpen(false);
          openDetail(id);
        }}
      />

      {/* Contact Detail Sheet */}
      <ContactDetailView
        open={detailOpen}
        onOpenChange={setDetailOpen}
        contactId={detailContactId}
        onUpdated={refresh}
      />

      {/* Import Modal */}
      <ImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={refresh}
      />

      {/* Custom Fields Manager (admin+) */}
      {canEditSettings && (
        <CustomFieldsManager
          open={customFieldsOpen}
          onOpenChange={setCustomFieldsOpen}
        />
      )}

      {transferOpen && selected.size > 0 && (
        <TransferDialog
          contactIds={[...selected]}
          onClose={() => setTransferOpen(false)}
          onDone={() => {
            setSelected(new Set());
            refresh();
          }}
        />
      )}

      {taskFor && (
        <TaskDialog
          contactId={taskFor}
          members={members}
          onClose={() => setTaskFor(null)}
          onSaved={refresh}
        />
      )}

      {calling && (
        <AfterCallDialog
          key={calling.id}
          contact={calling}
          onClose={() => setCalling(null)}
          onSaved={refresh}
        />
      )}

      {/* A first message can only be a template. */}
      <TemplatePicker
        open={templateFor !== null}
        onOpenChange={(open) => {
          if (!open) setTemplateFor(null);
        }}
        onSelect={(template, values) => void sendFirstTemplate(template, values)}
      />

      {trashOpen && (
        <TrashDialog onClose={() => setTrashOpen(false)} onRestored={refresh} />
      )}

      {/* Delete Confirmation */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">{t('deleteContactTitle')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteContactDesc', { name: deleteTarget?.name || deleteTarget?.phone || '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setDeleteConfirmOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('deleteBulkTitle')}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {t('deleteBulkDesc', { count: selected.size })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="bg-popover border-border">
            <Button
              variant="outline"
              onClick={() => setBulkDeleteOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleBulkDelete}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-4 animate-spin" />}
              {t('deleteBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
