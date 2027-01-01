"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useNow, useTranslations } from "next-intl";
import {
  ArrowLeft,
  BellOff,
  CalendarClock,
  Check,
  Copy,
  Ellipsis,
  LayoutTemplate,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  SendHorizontal,
  StickyNote,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { useShows } from "@/hooks/use-view";
import { LeadAiCalls } from "@/components/calling/lead-ai-calls";
import { LeadOrders } from "@/components/store/lead-orders";
import { ContactCare } from "@/components/contacts/contact-care";
import { CustomFieldInput } from "@/components/contacts/custom-field-input";
import { DeleteLead } from "@/components/contacts/delete-lead";
import { FormAnswers } from "@/components/contacts/form-answers";
import { SourceDetails, SourceLine, SourceQuestion, useLeadOrigin } from "@/components/contacts/lead-origin";
import { LeadStageControl } from "@/components/contacts/lead-stage-control";
import { PhoneNumbers } from "@/components/contacts/phone-numbers";
import { NextFollowUpRow, ScheduleFollowUp } from "@/components/drip/next-follow-up";
import { AfterCallDialog } from "@/components/inbox/after-call-dialog";
import { JoinBox } from "@/components/inbox/join-box";
import { ChannelIcon } from "@/components/inbox/row-icons";
import { TemplatePicker, type TemplateSendValues } from "@/components/inbox/template-picker";
import { LeadHistory } from "@/components/leads/lead-history";
import { ChatLeadScore } from "@/components/leads/lead-score";
import { Act, Fold } from "@/components/leads/panel-parts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { usePhone } from "@/hooks/use-media-query";
import { memberName, useMembers } from "@/hooks/use-members";
import { planCustomValueWrites } from "@/lib/contacts/custom-value-writes";
import { setOptOut } from "@/lib/contacts/opt-out";
import { extraPhones, phonesProblem, savePhones, type PhoneNumber } from "@/lib/contacts/phones";
import { addContactTag, deleteContactTag } from "@/lib/contacts/tag-api";
import { formatCurrency } from "@/lib/currency";
import { sendContactTemplate } from "@/lib/inbox/contact-template-send";
import { dialLink, shortAge } from "@/lib/inbox/row-status";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact, ContactNote, CustomField, Deal, MessageTemplate, Tag } from "@/types";

type Section = "source" | "form" | "details" | "deals" | "history";

interface Lead {
  contact: Contact;
  phones: PhoneNumber[];
  tags: Tag[];
  notes: ContactNote[];
  deals: Deal[];
  chatId: string | null;
  waitingSince: string | null;
}

/**
 * Everything about one lead: the same panel beside a chat and over the
 * contacts, tasks and ad events. Mount it with the contact as its key.
 */
export function LeadPanel({
  contactId,
  inChat = false,
  resyncToken = 0,
  onUpdated,
  onNoReplyNeeded,
  onClose,
  className,
}: {
  contactId: string;
  /** The chat is beside it, with its own buttons to call and to write. */
  inChat?: boolean;
  /** Increment to load everything again. */
  resyncToken?: number;
  onUpdated?: () => void;
  /** Offered beside "Reply pending". */
  onNoReplyNeeded?: () => void;
  onClose?: () => void;
  className?: string;
}) {
  const t = useTranslations("LeadPanel");
  const tDetail = useTranslations("Contacts.detailView");
  const tCare = useTranslations("Contacts.care");
  const tJoin = useTranslations("Inbox.join");
  const tRow = useTranslations("Inbox.rowStatus");
  const locale = useLocale();
  const now = useNow({ updateInterval: 60_000 }).getTime();
  const { accountId, canEditSettings } = useAuth();
  const canEdit = useCan("send-messages");
  const shows = useShows();

  const router = useRouter();
  const [lead, setLead] = useState<Lead | null>(null);
  const [gone, setGone] = useState(false);
  const [changes, setChanges] = useState(0);
  const version = changes + resyncToken;
  const [open, setOpen] = useState<ReadonlySet<Section>>(new Set());
  const [copied, setCopied] = useState(false);
  const [editingPhones, setEditingPhones] = useState(false);
  const [finding, setFinding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [calling, setCalling] = useState(false);
  const phone = usePhone();
  const [planning, setPlanning] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const detailsRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const db = createClient();
    const [contact, phones, tags, notes, deals, chat, waiting] = await Promise.all([
      db.from("contacts").select("*").eq("id", contactId).maybeSingle(),
      extraPhones(db, contactId),
      db.from("contact_tags").select("tags(*)").eq("contact_id", contactId),
      db.from("contact_notes").select("*").eq("contact_id", contactId).order("created_at", { ascending: false }),
      db.from("deals").select("*, stage:pipeline_stages(*)").eq("contact_id", contactId).order("created_at", { ascending: false }),
      db.from("conversations").select("id").eq("contact_id", contactId).limit(1).maybeSingle(),
      db.rpc("lead_waiting_since", { p_contact_id: contactId }),
    ]);
    if (contact.error) return;
    // Passed on to somebody else, and this person sees only their own.
    setGone(!contact.data);
    if (!contact.data) return;
    const row = contact.data as Contact;
    setLead({
      contact: row,
      phones: [{ phone: row.phone, label: row.phone_label ?? null }, ...phones],
      tags: ((tags.data ?? []) as unknown as { tags: Tag | null }[]).flatMap((r) => r.tags ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      notes: (notes.data ?? []) as ContactNote[],
      deals: (deals.data ?? []) as Deal[],
      chatId: chat.data?.id ?? null,
      waitingSince: (waiting.data as string | null) ?? null,
    });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  const reload = useCallback(() => setChanges((n) => n + 1), []);
  const changed = useCallback(() => {
    reload();
    onUpdated?.();
  }, [reload, onUpdated]);

  // What the AI, a colleague or the customer changes shows by itself.
  useEffect(() => {
    const db = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = db
      .channel(`lead-panel:${contactId}:${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "contacts", filter: `id=eq.${contactId}` }, () => {
        clearTimeout(timer);
        timer = setTimeout(reload, 500);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations", filter: `contact_id=eq.${contactId}` }, () => {
        clearTimeout(timer);
        timer = setTimeout(reload, 500);
      })
      .subscribe();
    return () => {
      clearTimeout(timer);
      void db.removeChannel(channel);
    };
  }, [contactId, reload]);

  const origin = useLeadOrigin(contactId, version, changed);

  if (gone || !lead) {
    return (
      <div className={cn("relative flex h-full flex-col items-center justify-center bg-card", className)}>
        {gone ? <p className="px-6 text-center text-sm text-muted-foreground">{t("gone")}</p> : <Loader2 className="size-5 animate-spin text-primary" />}
        {onClose && <CloseButton onClick={onClose} className="absolute top-3 right-3" />}
      </div>
    );
  }

  const { contact, phones, notes, deals } = lead;
  const handle = contactHandle(contact);
  const name = contact.name || handle || tDetail("unnamed");
  const onWhatsApp = Boolean(contact.phone || contact.wa_user_id);
  const optedOut = Boolean(contact.opted_out_at);
  const canJoin = canEdit && !contact.phone && Boolean(contact.instagram_id || contact.messenger_id);
  const href = dialLink(contact.phone);
  const quick: { key: string; label: string; Icon: typeof Phone; href?: string; run: () => void }[] = [
    ...(inChat && onClose ? [{ key: "chat", label: t("chat"), Icon: MessageCircle, run: onClose }]
      : lead.chatId ? [{ key: "chat", label: t("chat"), Icon: MessageCircle, run: () => router.push(`/inbox?c=${lead.chatId}`) }]
      : canEdit && onWhatsApp ? [{ key: "chat", label: t("template"), Icon: LayoutTemplate, run: () => setPicking(true) }] : []),
    ...(href ? [{ key: "call", label: t("call"), Icon: Phone, href, run: () => canEdit && setCalling(true) }] : []),
    ...(canEdit && shows("lead.followup") ? [{ key: "plan", label: t("followUp"), Icon: CalendarClock, run: () => setPlanning(true) }] : []),
    ...(canEdit && shows("lead.notes") ? [{ key: "note", label: t("note"), Icon: StickyNote, run: () => document.getElementById(`note-${contactId}`)?.focus() }] : []),
  ];

  function toggle(section: Section) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(section)) next.add(section);
      return next;
    });
  }

  async function copy() {
    await navigator.clipboard.writeText(handle);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function editDetails() {
    setOpen((prev) => new Set(prev).add("details"));
    setTimeout(() => detailsRef.current?.scrollIntoView({ block: "start" }), 50);
  }

  async function toggleOffers() {
    if (!accountId || !window.confirm(tCare(optedOut ? "optInConfirm" : "optOutConfirm"))) return;
    try {
      await setOptOut(createClient(), accountId, contactId, optedOut ? null : "manual");
    } catch {
      toast.error(tCare("optOutFailed"));
    }
    changed();
  }

  async function sendTemplate(template: MessageTemplate, values: TemplateSendValues) {
    setSending(true);
    try {
      const result = await sendContactTemplate(contactId, template, values);
      if (result.ok) toast.success(tDetail("toastTemplateSent", { name: template.name }));
      else toast.error(tDetail("toastTemplateFailed", { reason: result.reason }));
    } catch (err) {
      toast.error(tDetail("toastTemplateFailed", { reason: err instanceof Error ? err.message : tDetail("networkError") }));
    }
    setSending(false);
    changed();
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-card text-foreground", className)} data-testid="lead-panel">
      <header className="shrink-0 border-b border-border px-4 pt-3 pb-3">
        <div className="flex items-start gap-1.5 max-lg:items-center">
          {phone && onClose && (
            <button type="button" aria-label={t("close")} onClick={onClose} className="-ml-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-primary active:bg-muted">
              <ArrowLeft className="size-6" />
            </button>
          )}
          <h2 className="max-lg:text-xl min-w-0 flex-1 pt-0.5 text-[17px] leading-6 font-semibold wrap-break-word">{name}</h2>
          {shows("lead.score") && <ChatLeadScore contactId={contactId} canEdit={canEdit} changed={version} full />}
          {canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("more")} title={t("more")} className="text-muted-foreground" />}>
                <Ellipsis className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {shows("lead.details") && <DropdownMenuItem onClick={editDetails}><Pencil className="size-4" />{t("editDetails")}</DropdownMenuItem>}
                {canJoin && <DropdownMenuItem onClick={() => setFinding(true)}><UsersRound className="size-4" />{tJoin("find")}</DropdownMenuItem>}
                {/* Offers go out on WhatsApp only. */}
                {(onWhatsApp || optedOut) && (
                  <DropdownMenuItem onClick={() => void toggleOffers()}><BellOff className="size-4" />{tCare(optedOut ? "optIn" : "optOut")}</DropdownMenuItem>
                )}
                {canEditSettings && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}><Trash2 className="size-4" />{t("trash")}</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!phone && onClose && <CloseButton onClick={onClose} />}
        </div>

        <div className="flex min-h-8 items-center gap-2 text-sm">
          {handle && (
            <button type="button" onClick={() => void copy()} title={t("copy")} className="flex min-w-0 cursor-pointer items-center gap-2 rounded outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
              {!contact.phone && contact.instagram_username ? <ChannelIcon channel="instagram" /> : <Phone className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate tabular-nums">{handle}</span>
              {copied ? <Check className="size-3.5 shrink-0 text-primary" /> : <Copy className="size-3.5 shrink-0 text-muted-foreground" />}
            </button>
          )}
          <span className="flex-1" />
          {(canEdit || phones.length > 1) && (
            <Act aria-expanded={editingPhones} onClick={() => setEditingPhones((v) => !v)}>
              {phones.length > 1 ? t("numbers", { count: phones.length }) : t("addNumber")}
            </Act>
          )}
        </div>
        {editingPhones && <PhoneEditor contact={contact} saved={contact.phone ? phones : phones.slice(1)} onDone={() => setEditingPhones(false)} onSaved={changed} canEdit={canEdit} />}

        {origin && shows("lead.source") && <div className="mt-1.5"><SourceLine origin={origin} open={open.has("source")} onToggle={() => toggle("source")} /></div>}
        {shows("lead.tags") && <Tags contactId={contactId} tags={lead.tags} onChanged={changed} />}
        {optedOut && (
          <p className="mt-2 text-[13px] text-red-700 dark:text-red-400">
            {t("noOffers")} {contact.opted_out_source && tCare(`source.${contact.opted_out_source}`)}
          </p>
        )}
        {phone && quick.length > 0 && (
          <div className="mt-3 flex gap-2" data-testid="lead-quick">
            {quick.map(({ key, label, Icon, href: to, run }) => {
              const face = <><Icon aria-hidden className="size-5.5 text-primary" />{label}</>;
              return to ? <a key={key} href={to} onClick={run} className={QUICK}>{face}</a>
                : <button key={key} type="button" onClick={run} className={QUICK}>{face}</button>;
            })}
          </div>
        )}
        {!phone && !inChat && (lead.chatId || (canEdit && onWhatsApp) || href) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {lead.chatId && <Button variant="outline" render={<Link href={`/inbox?c=${lead.chatId}`} />} nativeButton={false}><MessageCircle />{t("chat")}</Button>}
            {href && (
              <Button
                variant="outline"
                nativeButton={false}
                render={
                  <a
                    href={href}
                    onClick={(e) => {
                      if (!canEdit) return;
                      // A computer has no dialer; there the window shows the number.
                      if (!window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
                      setCalling(true);
                    }}
                  />
                }
              >
                <Phone />{t("call")}
              </Button>
            )}
            {canEdit && onWhatsApp && (
              <Button variant="outline" disabled={sending} onClick={() => setPicking(true)}>
                {sending ? <Loader2 className="animate-spin" /> : <LayoutTemplate />}{t("template")}
              </Button>
            )}
          </div>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom,0px)]">
        <div className="border-b border-border px-4 py-1.5">
          {origin && shows("lead.source") && <SourceQuestion origin={origin} />}
          {lead.waitingSince && (
            <div className="flex min-h-9 items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400" data-testid="reply-pending">
              <span aria-hidden className="size-2 rounded-full bg-current" />
              <span className="flex-1">{tRow("reply", { age: shortAge(lead.waitingSince, now, locale) })}</span>
              {canEdit && onNoReplyNeeded && (
                <button type="button" onClick={onNoReplyNeeded} className="text-[13px] font-normal text-muted-foreground hover:text-primary">{t("noReplyNeeded")}</button>
              )}
              {!inChat && lead.chatId && (
                <Link href={`/inbox?c=${lead.chatId}`} className="text-[13px] font-normal text-muted-foreground hover:text-primary">{t("reply")}</Link>
              )}
            </div>
          )}
          <JoinBox contactId={contactId} version={version} finding={finding} onFound={() => setFinding(false)} />
          <LeadStageControl contactId={contactId} version={version} onChanged={changed} />
          {shows("lead.followup") && <NextFollowUpRow contact={contact} version={version} onChanged={changed} />}
          {shows("lead.care") && <ContactCare contactId={contactId} version={version} onChanged={changed} />}
          {shows("lead.calls") && <LeadAiCalls contactId={contactId} name={name} hasPhone={Boolean(contact.phone)} canEdit={canEdit} version={version} />}
          {shows("lead.orders") && <LeadOrders contactId={contactId} name={name} canEdit={canEdit} version={version} />}
        </div>

        {shows("lead.notes") && <Notes contactId={contactId} notes={notes} onChanged={reload} />}

        {origin && shows("lead.origin") && (
          <Fold title={t("sections.source")} hint={origin.campaign} open={open.has("source")} onToggle={() => toggle("source")}>
            <SourceDetails origin={origin} />
          </Fold>
        )}
        {shows("lead.form") && <FormAnswers contactId={contactId} version={version} open={open.has("form")} onToggle={() => toggle("form")} />}
        {shows("lead.details") && <div ref={detailsRef}>
          <Fold title={t("sections.details")} hint={contact.company} open={open.has("details")} onToggle={() => toggle("details")}>
            <Details contact={contact} canEdit={canEdit} onSaved={changed} />
          </Fold>
        </div>}
        {deals.length > 0 && shows("lead.deals") && (
          <Fold title={t("sections.deals")} hint={deals.length} open={open.has("deals")} onToggle={() => toggle("deals")}>
            {deals.map((deal) => <DealLine key={deal.id} deal={deal} />)}
          </Fold>
        )}
        {shows("lead.history") && <Fold title={t("sections.history")} open={open.has("history")} onToggle={() => toggle("history")}>
          <LeadHistory contactId={contactId} createdAt={contact.created_at} version={version} />
        </Fold>}
      </div>

      {deleting && (
        <DeleteLead
          contactId={contactId}
          name={name}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            onClose?.();
            onUpdated?.();
          }}
          onRestored={changed}
        />
      )}
      {planning && <ScheduleFollowUp contact={contact} onClose={() => setPlanning(false)} onSaved={changed} />}
      {calling && <AfterCallDialog contact={contact} onClose={() => setCalling(false)} onSaved={changed} />}
      <TemplatePicker open={picking} onOpenChange={setPicking} onSelect={(template, values) => void sendTemplate(template, values)} />
    </div>
  );
}

const QUICK = "flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-muted text-[13px] font-medium active:bg-muted/60";

function CloseButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const t = useTranslations("LeadPanel");
  return (
    <Button variant="ghost" size="icon-sm" aria-label={t("close")} title={t("close")} onClick={onClick} className={cn("text-muted-foreground", className)}>
      <X className="size-4" />
    </Button>
  );
}

/** The numbers of the lead; the first one gets the messages. */
function PhoneEditor({ contact, saved, canEdit, onDone, onSaved }: {
  contact: Contact;
  saved: PhoneNumber[];
  canEdit: boolean;
  onDone: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("Contacts.detailView");
  const tPanel = useTranslations("LeadPanel");
  const { accountId } = useAuth();
  // One number so far: whoever opens this wants to write another.
  const [phones, setPhones] = useState<PhoneNumber[]>(() =>
    saved.length < 2 ? [...saved, { phone: "", label: saved.length ? "alternate" : "whatsapp" }] : saved,
  );
  const [saving, setSaving] = useState(false);

  async function save() {
    const numbers = phones.filter((n) => n.phone.trim());
    if (!accountId) return;
    if (!numbers.length) {
      // Somebody from Instagram or Messenger may have none.
      if (contact.phone) toast.error(t("toastPhoneRequired"));
      else onDone();
      return;
    }
    // A new number must start with `+` and a country code (issue #586);
    // the digits-only form that the webhook stores may stay.
    const problem = phonesProblem(numbers, saved);
    if (problem) return void toast.error(t(problem === "twice" ? "toastPhoneTwice" : "toastPhoneNeedsCountryCode"));
    setSaving(true);
    const { takenBy, error } = await savePhones(createClient(), accountId, contact.id, numbers);
    setSaving(false);
    if (takenBy !== undefined || error) {
      return void toast.error(takenBy ? t("toastPhoneTaken", { name: takenBy }) : takenBy === "" ? t("toastPhoneTakenHidden") : t("toastUpdateFailed"));
    }
    toast.success(t("toastUpdated"));
    onSaved();
    onDone();
  }

  return (
    <fieldset disabled={!canEdit} className="my-2 max-h-[50dvh] space-y-3 overflow-y-auto rounded-xl bg-muted/60 p-3">
      <PhoneNumbers value={phones} onChange={setPhones} />
      {canEdit && (
        <div className="flex gap-2">
          <Button size="sm" disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="animate-spin" />}{tPanel("save")}</Button>
          <Button size="sm" variant="ghost" onClick={onDone}>{tPanel("cancel")}</Button>
        </div>
      )}
    </fieldset>
  );
}

const NEW_TAG_COLOR = "#8b5cf6";

function Tags({ contactId, tags, onChanged }: { contactId: string; tags: Tag[]; onChanged: () => void }) {
  const t = useTranslations("LeadPanel");
  const tOld = useTranslations("Inbox.sidebar");
  const { accountId, user } = useAuth();
  const canEdit = useCan("send-messages");
  // Only the owner and admins may make a tag that is new to the account.
  const canCreate = useCan("edit-settings");
  const [all, setAll] = useState<Tag[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const free = all?.filter((tag) => !tags.some((mine) => mine.id === tag.id));

  async function run(change: () => Promise<unknown>) {
    setBusy(true);
    try {
      await change();
      setName("");
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tOld("tagUpdateFailed"));
    }
    setBusy(false);
  }

  async function create() {
    const wanted = name.trim();
    let tag = all?.find((one) => one.name.toLowerCase() === wanted.toLowerCase());
    if (!tag) {
      const { data, error } = await createClient()
        .from("tags")
        .insert({ user_id: user?.id, account_id: accountId, name: wanted, color: NEW_TAG_COLOR })
        .select()
        .single();
      if (error) throw new Error(tOld("tagUpdateFailed"));
      tag = data as Tag;
      setAll((prev) => [...(prev ?? []), tag as Tag]);
    }
    await addContactTag(contactId, tag.id);
  }

  if (!tags.length && !canEdit) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="lead-tags">
      {tags.map((tag) => (
        <span key={tag.id} className="inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium" style={{ backgroundColor: `${tag.color}20`, color: tag.color }}>
          <span className="truncate">{tag.name}</span>
          {canEdit && (
            <button
              type="button"
              aria-label={tOld("removeTag", { tag: tag.name })}
              title={tOld("removeTag", { tag: tag.name })}
              disabled={busy}
              onClick={() => void run(() => deleteContactTag(contactId, tag.id))}
              className="cursor-pointer rounded-full opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {canEdit && (
        <Popover
          onOpenChange={(open) => {
            if (open) void createClient().from("tags").select("*").order("name").then(({ data }) => setAll((data ?? []) as Tag[]));
          }}
        >
          <PopoverTrigger render={<button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs text-muted-foreground outline-none hover:border-primary hover:text-primary focus-visible:ring-2 focus-visible:ring-ring" />}>
            <Plus className="size-3" />{t("tag")}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 gap-3 p-3">
            {free?.length ? (
              <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                {free.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => addContactTag(contactId, tag.id))}
                    className="max-w-full cursor-pointer truncate rounded-full px-2.5 py-1 text-xs font-medium outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring"
                    style={{ backgroundColor: `${tag.color}20`, color: tag.color }}
                  >
                    {tag.name}
                  </button>
                ))}
              </div>
            ) : free ? (
              <p className="text-sm text-muted-foreground">{t(all?.length ? "allTagsOn" : "noTags")}</p>
            ) : (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            )}
            {canCreate && (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim()) void run(create);
                }}
              >
                <Input value={name} onChange={(e) => setName(e.target.value)} aria-label={t("newTag")} placeholder={t("newTag")} maxLength={50} />
                <Button type="submit" disabled={!name.trim() || busy}>{t("add")}</Button>
              </form>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function Notes({ contactId, notes, onChanged }: { contactId: string; notes: ContactNote[]; onChanged: () => void }) {
  const t = useTranslations("LeadPanel");
  const tOld = useTranslations("Contacts.detailView");
  const locale = useLocale();
  const { accountId, user } = useAuth();
  const canEdit = useCan("send-messages");
  const members = useMembers();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);

  async function add() {
    if (!draft.trim() || busy) return;
    if (!user || !accountId) return void toast.error(tOld("toastNotAuthenticated"));
    setBusy(true);
    const { error } = await createClient()
      .from("contact_notes")
      .insert({ contact_id: contactId, account_id: accountId, user_id: user.id, note_text: draft.trim() });
    setBusy(false);
    if (error) return void toast.error(tOld("toastNoteAddFailed"));
    setDraft("");
    onChanged();
  }

  async function remove(id: string) {
    const { error } = await createClient().from("contact_notes").delete().eq("id", id);
    if (error) return void toast.error(tOld("toastNoteDeleteFailed"));
    toast.success(tOld("toastNoteDeleted"));
    onChanged();
  }

  if (!canEdit && !notes.length) return null;
  return (
    <section aria-label={t("notes")} className="space-y-3 border-b border-border px-4 py-3" data-testid="lead-notes">
      {canEdit && (
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <textarea
            id={`note-${contactId}`}
            value={draft}
            rows={1}
            aria-label={t("writeNote")}
            placeholder={t("writeNote")}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void add();
            }}
            className="field-sizing-content block max-h-40 min-h-9 w-full resize-none rounded-lg bg-muted py-2 pr-11 pl-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:text-base"
          />
          {draft.trim() && (
            <Button type="submit" variant="ghost" size="icon-sm" disabled={busy} aria-label={t("saveNote")} title={t("saveNote")} className="absolute right-1 bottom-1 text-primary">
              {busy ? <Loader2 className="animate-spin" /> : <SendHorizontal />}
            </Button>
          )}
        </form>
      )}
      {(all ? notes : notes.slice(0, 1)).map((note) => (
        <div key={note.id} className="flex items-start gap-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className={cn("wrap-break-word whitespace-pre-wrap", !all && "line-clamp-4")}>{note.note_text}</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {[
                memberName(members.find((m) => m.user_id === note.user_id)),
                new Date(note.created_at).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
              ].filter(Boolean).join(", ")}
            </p>
          </div>
          {all && canEdit ? (
            <Button variant="ghost" size="icon-sm" aria-label={t("deleteNote")} title={t("deleteNote")} onClick={() => void remove(note.id)} className="text-muted-foreground hover:text-destructive">
              <Trash2 />
            </Button>
          ) : !all ? (
            <Act onClick={() => setAll(true)}>{t("allNotes", { count: notes.length })}</Act>
          ) : null}
        </div>
      ))}
      {all && notes.length > 0 && <Act className="block py-0" onClick={() => setAll(false)}>{t("less")}</Act>}
    </section>
  );
}

/** Name, mail, company and the business's own fields, all saved at once. */
function Details({ contact, canEdit, onSaved }: { contact: Contact; canEdit: boolean; onSaved: () => void }) {
  const t = useTranslations("Contacts.detailView");
  const tPanel = useTranslations("LeadPanel");
  const locale = useLocale();
  const [form, setForm] = useState({ name: contact.name ?? "", email: contact.email ?? "", company: contact.company ?? "" });
  const [fields, setFields] = useState<CustomField[]>([]);
  const [before, setBefore] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const db = createClient();
    void Promise.all([
      db.from("custom_fields").select("*").order("field_name"),
      db.from("contact_custom_values").select("custom_field_id, value").eq("contact_id", contact.id),
    ]).then(([all, mine]) => {
      if (cancelled) return;
      const saved = Object.fromEntries((mine.data ?? []).map((v) => [v.custom_field_id, v.value ?? ""]));
      setFields((all.data ?? []) as CustomField[]);
      setBefore(saved);
      setValues(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [contact.id]);

  async function save() {
    setSaving(true);
    const db = createClient();
    const { error } = await db
      .from("contacts")
      .update({
        name: form.name.trim() || null,
        email: form.email.trim() || null,
        company: form.company.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", contact.id);
    // Only what was changed here: a colleague may have filled another field meanwhile.
    const { upserts, clearedFieldIds } = planCustomValueWrites(
      contact.id,
      Object.fromEntries(Object.entries(values).filter(([id, value]) => value !== (before[id] ?? ""))),
    );
    const own = [
      upserts.length > 0 && (await db.from("contact_custom_values").upsert(upserts, { onConflict: "contact_id,custom_field_id" })).error,
      clearedFieldIds.length > 0 && (await db.from("contact_custom_values").delete().eq("contact_id", contact.id).in("custom_field_id", clearedFieldIds)).error,
    ].some(Boolean);
    setSaving(false);
    if (error || own) toast.error(t(error ? "toastUpdateFailed" : "toastCustomFieldsFailed"));
    else {
      setBefore(values);
      toast.success(t("toastUpdated"));
    }
    onSaved();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={!canEdit || saving} className="space-y-3">
        {(["name", "email", "company"] as const).map((key) => (
          <div key={key} className="space-y-1">
            <Label htmlFor={`lead-${key}`} className="text-xs text-muted-foreground">{t(key)}</Label>
            <Input id={`lead-${key}`} type={key === "email" ? "email" : "text"} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
          </div>
        ))}
        {fields.map((field) => (
          <div key={field.id} className="space-y-1">
            <Label className="text-xs text-muted-foreground capitalize">{field.field_name}</Label>
            <CustomFieldInput field={field} value={values[field.id] ?? ""} onChange={(value) => setValues((prev) => ({ ...prev, [field.id]: value }))} />
          </div>
        ))}
        {canEdit && (
          <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{tPanel("saveChanges")}</Button>
        )}
      </fieldset>
      <p className="mt-3 text-[13px] text-muted-foreground">
        {tPanel("addedOn", { date: new Date(contact.created_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) })}
      </p>
    </form>
  );
}

function DealLine({ deal }: { deal: Deal }) {
  const t = useTranslations("LeadPanel");
  const { defaultCurrency } = useAuth();
  const status = deal.status === "won" || deal.status === "lost" ? t(`deal.${deal.status}`) : null;
  return (
    <div className="flex items-start gap-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium wrap-break-word">{deal.title}</p>
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          {deal.stage && <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: deal.stage.color }} />}
          {[deal.stage?.name, status].filter(Boolean).join(", ")}
        </p>
      </div>
      <span className="shrink-0 font-medium tabular-nums">{formatCurrency(deal.value ?? 0, deal.currency || defaultCurrency)}</span>
    </div>
  );
}
