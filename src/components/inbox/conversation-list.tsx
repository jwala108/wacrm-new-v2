"use client";

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";
import { useShows } from "@/hooks/use-view";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import { useDrafts } from "@/lib/inbox/drafts";
import { avatarInitial, avatarTint } from "@/lib/inbox/avatar-tint";
import { applyInboxFilter, type InboxFilter } from "@/lib/inbox/inbox-filters";
import { cn } from "@/lib/utils";
import {
  byNewest,
  handledByAi,
  pinnedFirst,
  rowStatus,
  rowTime,
  waitingSince,
  type InboxRow,
  type InboxRows,
} from "@/lib/inbox/row-status";
import { fetchAiAccountStatus } from "@/lib/ai/account-status-cache";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Channel, Contact, Conversation, Tag } from "@/types";
import { Search, ChevronDown, SlidersHorizontal, CalendarClock, Ellipsis, X, Plus, Pin, PinOff, Mail, MailOpen, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { ChannelIcon, HandlerIcon, SentTicks, SourceIcon } from "@/components/inbox/row-icons";
import { RowStatusText } from "@/components/inbox/row-status-text";
import { MessageSearchResults } from "@/components/inbox/message-search-results";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScheduleFollowUp } from "@/components/drip/next-follow-up";
import { HeaderActions } from "@/components/layout/header-actions";
import { SwipeRow, type SwipeAction } from "@/components/inbox/swipe-row";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useChatPins } from "@/hooks/use-chat-pins";
import { usePhone } from "@/hooks/use-media-query";

const QUICK_FILTERS = [
  { value: "all", label: "filterAll" },
  { value: "mine", label: "filterMine" },
  { value: "waiting", label: "filterReplyShort" },
  { value: "unread", label: "filterUnread" },
  { value: "late", label: "filterLateShort" },
] as const;

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: (conversations: Conversation[]) => void;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled. Optional so existing callers keep working.
   */
  resyncToken?: number;
  initialFilter?: InboxFilter;
  onNewConversation?: () => void;
  /** Opens the chat at a message found by the search. */
  onOpenMessage: (conversationId: string, messageId: string) => void;
  /** Status, source and next step by chat. null while they load. */
  rows: InboxRows | null;
  now: number;
  onMarkUnread: (conversation: Conversation, unread: boolean) => void;
  onNoReplyNeeded: (conversation: Conversation) => void;
  /** A follow-up was planned from the list. */
  onPlanned?: () => void;
}

export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
  initialFilter = "all",
  onNewConversation,
  onOpenMessage,
  rows,
  now,
  onMarkUnread,
  onNoReplyNeeded,
  onPlanned,
}: ConversationListProps) {
  const phone = usePhone();
  const t = useTranslations("Inbox.conversationList");
  const tGate = useTranslations("GatedButton");
  const canSend = useCan("send-messages");
  const shows = useShows();

  const FILTER_OPTIONS: { label: string; value: InboxFilter }[] = useMemo(() => [
    { label: t("filterHelp"), value: "help" },
    { label: t("filterFailed"), value: "failed" },
    { label: t("filterUnassigned"), value: "unassigned" },
    { label: t("filterExpiring"), value: "expiring" },
    { label: t("filterOpen"), value: "open" },
    { label: t("filterPending"), value: "pending" },
    { label: t("filterClosed"), value: "closed" },
  ], [t]);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [channel, setChannel] = useState<Channel | null>(null);
  const tChannel = useTranslations("Inbox.channel");
  // With WhatsApp alone there is nothing to tell apart.
  const manyChannels = conversations.some((c) => c.channel && c.channel !== "whatsapp");
  const { accountId, user } = useAuth();
  const me = user?.id;
  const { pins, setPinned } = useChatPins(resyncToken);
  const drafts = useDrafts(me);
  // The chat whose menu is open after a long press.
  const [menuFor, setMenuFor] = useState<Conversation | null>(null);
  const [planFor, setPlanFor] = useState<Contact | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const togglePin = async (conv: Conversation) => {
    if (!(await setPinned(conv.id, !pins?.has(conv.id)))) toast.error(t("pinFailed"));
  };
  const [autoReplyOn, setAutoReplyOn] = useState(false);
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void fetchAiAccountStatus(accountId).then((status) => {
      if (!cancelled) setAutoReplyOn(status.autoReplyOn);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, resyncToken]);
  const [loading, setLoading] = useState(true);
  // Contact-based filters (issue #272). Tags use OR logic (a conversation
  // matches if its contact carries any selected tag), consistent with
  // Broadcast audience filtering. Company is an exact match on the field.
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` — so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value — the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select(CONVERSATION_SELECT)
        .order("last_message_at", { ascending: false });

      if (cancelled) return;

      if (error) {
        // Supabase errors have non-enumerable properties — log fields explicitly
        console.error("Failed to fetch conversations:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        setLoading(false);
        return;
      }

      onConversationsLoadedRef.current(normalizeConversations(data ?? []));
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus — catches
    // up on any events sent while the WS was disconnected or throttled.
  }, [resyncToken]);

  // Tag definitions for the filter picker — loaded once so labels/colours
  // stay stable regardless of which conversations happen to be loaded.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("tags").select("*").order("name");
      if (!cancelled && data) setTags(data as Tag[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Company options are derived from the loaded conversations — there's no
  // separate companies table, and only companies with a live conversation
  // are worth offering as an inbox filter.
  const companies = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      const co = c.contact?.company?.trim();
      if (co) set.add(co);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [conversations]);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const byFilter = useCallback(
    (value: InboxFilter) =>
      applyInboxFilter(
        conversations,
        value,
        now,
        (c) => waitingSince(c, rows?.[c.id]),
        (c) => rows?.[c.id]?.need ?? null,
        me,
      ),
    [conversations, rows, now, me],
  );
  const quickFilters = useMemo(
    () => QUICK_FILTERS.map((f) => ({ ...f, count: f.value === "all" ? 0 : byFilter(f.value).length })),
    [byFilter],
  );

  const filtered = useMemo(() => {
    let result = byFilter(filter);

    if (channel) result = result.filter((c) => (c.channel ?? "whatsapp") === channel);

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        })
      );
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? "";
        const phone = (c.contact ? contactHandle(c.contact) : "").toLowerCase();
        const lastMsg = c.last_message_text?.toLowerCase() ?? "";
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    // These two are already sorted by who waits longest.
    return pinnedFirst(
      filter === "waiting" || filter === "expiring" ? result : [...result].sort(byNewest),
      pins ?? new Set(),
    );
  }, [byFilter, filter, channel, search, selectedTagIds, selectedCompany, pins]);

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  }, []);

  const showMore = shows("list.more");
  const showTags = shows("list.tags");
  const showCompanies = showTags && companies.length > 0;

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  const activeFilter = FILTER_OPTIONS.find((o) => o.value === filter);
  // What the round button has chosen, each with a way back.
  const chosen: { key: string; label: string; color?: string; clear: () => void }[] = [
    ...(activeFilter ? [{ key: "filter", label: activeFilter.label, clear: () => setFilter("all") }] : []),
    ...(channel ? [{ key: "channel", label: tChannel(channel), clear: () => setChannel(null) }] : []),
    ...selectedTagIds.map((id) => {
      const tag = tagsById.get(id);
      return { key: id, label: tag?.name ?? t("tags"), color: tag?.color ?? "var(--muted-foreground)", clear: () => toggleTag(id) };
    }),
    ...(selectedCompany ? [{ key: "company", label: selectedCompany, clear: () => setSelectedCompany(null) }] : []),
  ];
  const clearChosen = () => {
    if (activeFilter) setFilter("all");
    setChannel(null);
    setSelectedTagIds([]);
    setSelectedCompany(null);
  };

  const newButton = onNewConversation && (
    <GatedButton
      size="icon"
      canAct={canSend}
      gateReason={tGate("reasons.sendMessages")}
      title={t("newMessage")}
      aria-label={t("newMessage")}
      onClick={onNewConversation}
      className="size-10 shrink-0 rounded-full"
    >
      <Plus className="size-5" />
    </GatedButton>
  );
  const hasFilters = showMore || manyChannels || (showTags && tags.length > 0) || showCompanies;

  return (
    // The inbox page sets the width.
    <div className="flex h-full w-full flex-col border-border bg-card max-lg:bg-background lg:border-r">
      {/* Search + Filter */}
      <div className="space-y-2.5 px-3 pt-3 pb-2.5 max-lg:px-4 max-lg:pt-1 lg:px-4">
        <div className="flex items-center gap-2.5">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={handleSearchChange}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              className="h-10 w-full rounded-full border border-transparent bg-muted max-lg:h-11 pr-4 pl-11 text-base text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/50 pointer-fine:text-[14.4px]"
            />
          </div>
          {phone ? (
            <>
              <HeaderActions>{newButton}</HeaderActions>
              {hasFilters && (
                <button
                  type="button"
                  aria-label={t("filterMore")}
                  onClick={() => setFiltersOpen(true)}
                  className={cn(
                    "flex size-11 shrink-0 items-center justify-center rounded-full",
                    chosen.length > 0 ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground",
                  )}
                >
                  <SlidersHorizontal className="size-5" />
                </button>
              )}
            </>
          ) : newButton}
        </div>

        <div className="flex items-center gap-x-1 gap-y-1.5 max-lg:slide-row max-lg:-mx-4 max-lg:gap-x-2 max-lg:px-4 lg:flex-wrap lg:gap-x-1.5">
        {shows("list.quick") && <div role="group" aria-label={t("quickFilters")} className="contents">
          {quickFilters.map((f) => {
            // "reply" comes from a link on the dashboard.
            const on = filter === f.value || (f.value === "waiting" && filter === "reply");
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(f.value)}
                className={cn(
                  "tap h-8 rounded-full border px-2.75 text-sm font-medium whitespace-nowrap max-lg:h-9 max-lg:px-3.5 max-lg:text-[15px]",
                  on
                    ? "border-primary/40 bg-primary-soft text-primary"
                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {t(f.label)}
                {f.count > 0 && <span className="text-xs font-normal"> {f.count}</span>}
              </button>
            );
          })}
        </div>}

        {hasFilters && !phone && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("filterMore")}
              title={t("filterMore")}
              className={cn(
                "tap inline-flex size-8 shrink-0 items-center justify-center rounded-full border hover:bg-muted",
                chosen.length > 0 ? "border-primary/40 bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <ChevronDown className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-96 w-60 border-border bg-popover">
              {showMore && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("filterMore")}</DropdownMenuLabel>
                  {FILTER_OPTIONS.map((opt) => (
                    <DropdownMenuItem
                      key={opt.value}
                      onClick={() => setFilter(filter === opt.value ? "all" : opt.value)}
                      className={cn("text-sm", filter === opt.value && "text-primary")}
                    >
                      {opt.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              )}
              {manyChannels && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("channel")}</DropdownMenuLabel>
                  {([null, "whatsapp", "instagram", "messenger"] as const).map((c) => (
                    <DropdownMenuItem key={c ?? "all"} onClick={() => setChannel(c)} className={cn("text-sm", c === channel && "text-primary")}>
                      {c && <ChannelIcon channel={c} />}
                      {tChannel(c ?? "all")}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              )}
              {showTags && tags.length > 0 && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("tags")}</DropdownMenuLabel>
                  {tags.map((tag) => (
                    <DropdownMenuCheckboxItem
                      key={tag.id}
                      checked={selectedTagIds.includes(tag.id)}
                      onCheckedChange={() => toggleTag(tag.id)}
                      className="text-sm"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                        <span className="truncate">{tag.name}</span>
                      </span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuGroup>
              )}
              {showCompanies && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("company")}</DropdownMenuLabel>
                  {companies.map((co) => (
                    <DropdownMenuItem
                      key={co}
                      onClick={() => setSelectedCompany(selectedCompany === co ? null : co)}
                      className={cn("text-sm", selectedCompany === co && "text-primary")}
                    >
                      <span className="truncate">{co}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        </div>

        {chosen.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {chosen.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={c.clear}
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs text-foreground hover:bg-muted/70"
              >
                {c.color && <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />}
                <span className="max-w-32 truncate">{c.label}</span>
                <X className="size-3" />
              </button>
            ))}
            {chosen.length > 1 && (
              <button type="button" onClick={clearChosen} className="h-7 px-1.5 text-xs text-muted-foreground hover:text-foreground">
                {t("clearAll")}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space — the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1">
        {loading || rows === null || pins === null ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : filtered.length === 0 ? (
          <div className={cn("px-4 text-center", search.trim() ? "py-6" : "py-12")}>
            <p className="text-sm text-muted-foreground">{t("noConversations")}</p>
          </div>
        ) : (
          <div className="flex flex-col pb-2.5 lg:gap-0.5 lg:px-2.5">
            {filtered.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                row={rows[conv.id]}
                now={now}
                autoReplyOn={autoReplyOn}
                showChannel={manyChannels}
                isActive={conv.id === activeConversationId}
                pinned={pins.has(conv.id)}
                draft={drafts[conv.id]}
                onSelect={handleSelect}
                onPin={togglePin}
                onMarkUnread={canSend ? onMarkUnread : undefined}
                onNoReplyNeeded={canSend ? onNoReplyNeeded : undefined}
                onHold={setMenuFor}
                onFollowUp={canSend && shows("chat.date") ? setPlanFor : undefined}
                phone={phone}
                t={t}
              />
            ))}
          </div>
        )}
        <MessageSearchResults query={search} onOpen={onOpenMessage} />
      </ScrollArea>

      <Sheet open={menuFor !== null} onOpenChange={(open) => !open && setMenuFor(null)}>
        {menuFor && (
          <SheetContent side="bottom" className="gap-1 rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
            <SheetTitle className="truncate pr-10 pb-2">
              {(menuFor.contact && (menuFor.contact.name || contactHandle(menuFor.contact))) || t("unknown")}
            </SheetTitle>
            {shows("list.pin") && <button
              type="button"
              className={MENU_ITEM}
              onClick={() => {
                void togglePin(menuFor);
                setMenuFor(null);
              }}
            >
              {pins?.has(menuFor.id) ? <PinOff className="size-5" /> : <Pin className="size-5" />}
              {t(pins?.has(menuFor.id) ? "unpin" : "pin")}
            </button>}
            {canSend && shows("chat.date") && menuFor.contact && !menuFor.contact.blocked_at && (
              <button
                type="button"
                className={MENU_ITEM}
                onClick={() => {
                  setPlanFor(menuFor.contact ?? null);
                  setMenuFor(null);
                }}
              >
                <CalendarClock className="size-5" />
                {t("followUp")}
              </button>
            )}
            {canSend && !menuFor.contact?.blocked_at && waitingSince(menuFor, rows?.[menuFor.id]) && (
              <button
                type="button"
                className={MENU_ITEM}
                onClick={() => {
                  onNoReplyNeeded(menuFor);
                  setMenuFor(null);
                }}
              >
                <CheckCheck className="size-5" />
                {t("noReplyNeeded")}
              </button>
            )}
            {canSend && (
              <button
                type="button"
                className={MENU_ITEM}
                onClick={() => {
                  onMarkUnread(menuFor, menuFor.unread_count === 0);
                  setMenuFor(null);
                }}
              >
                {menuFor.unread_count > 0 ? <MailOpen className="size-5" /> : <Mail className="size-5" />}
                {t(menuFor.unread_count > 0 ? "markRead" : "markUnread")}
              </button>
            )}
          </SheetContent>
        )}
      </Sheet>

      {planFor && <ScheduleFollowUp contact={planFor} onClose={() => setPlanFor(null)} onSaved={onPlanned} />}

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-5 overflow-y-auto rounded-t-2xl p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
          <SheetTitle className="text-lg">{t("filterMore")}</SheetTitle>
          {showMore && (
            <FilterGroup>
              {FILTER_OPTIONS.map((o) => (
                <FilterChip key={o.value} on={filter === o.value} onClick={() => setFilter(filter === o.value ? "all" : o.value)}>{o.label}</FilterChip>
              ))}
            </FilterGroup>
          )}
          {manyChannels && (
            <FilterGroup label={t("channel")}>
              {(["whatsapp", "instagram", "messenger"] as const).map((c) => (
                <FilterChip key={c} on={channel === c} onClick={() => setChannel(channel === c ? null : c)}>
                  <ChannelIcon channel={c} />{tChannel(c)}
                </FilterChip>
              ))}
            </FilterGroup>
          )}
          {showTags && tags.length > 0 && (
            <FilterGroup label={t("tags")}>
              {tags.map((tag) => (
                <FilterChip key={tag.id} on={selectedTagIds.includes(tag.id)} onClick={() => toggleTag(tag.id)}>
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                  <span className="truncate">{tag.name}</span>
                </FilterChip>
              ))}
            </FilterGroup>
          )}
          {showCompanies && (
            <FilterGroup label={t("company")}>
              {companies.map((co) => (
                <FilterChip key={co} on={selectedCompany === co} onClick={() => setSelectedCompany(selectedCompany === co ? null : co)}>
                  <span className="truncate">{co}</span>
                </FilterChip>
              ))}
            </FilterGroup>
          )}
          <div className="flex gap-2">
            <Button variant="outline" className="h-12 flex-1 text-base" disabled={chosen.length === 0} onClick={clearChosen}>{t("clearAll")}</Button>
            <Button className="h-12 flex-1 text-base" onClick={() => setFiltersOpen(false)}>{t("showChats", { count: filtered.length })}</Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function FilterGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      {label && <p className="mb-2 text-sm text-muted-foreground">{label}</p>}
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function FilterChip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 max-w-full items-center gap-2 rounded-full border px-4 text-[15px] font-medium",
        on ? "border-primary/40 bg-primary-soft text-primary" : "border-border text-foreground active:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

const MENU_ITEM = "flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-base hover:bg-muted";
const ROW_ACTION =
  "inline-flex size-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:text-primary";
const HOLD_MS = 450;

interface ConversationItemProps {
  conversation: Conversation;
  row: InboxRow | undefined;
  now: number;
  autoReplyOn: boolean;
  showChannel: boolean;
  isActive: boolean;
  pinned: boolean;
  /** Text typed here and not sent. */
  draft: string | undefined;
  onSelect: (conversation: Conversation) => void;
  onPin: (conversation: Conversation) => void;
  onMarkUnread?: (conversation: Conversation, unread: boolean) => void;
  onNoReplyNeeded?: (conversation: Conversation) => void;
  onHold: (conversation: Conversation) => void;
  onFollowUp?: (contact: Contact) => void;
  phone: boolean;
  t: ReturnType<typeof useTranslations>;
}

function ConversationItem({
  conversation,
  row,
  now,
  autoReplyOn,
  showChannel,
  isActive,
  pinned,
  draft,
  onSelect,
  onPin,
  onMarkUnread,
  onNoReplyNeeded,
  onHold,
  onFollowUp,
  phone,
  t,
}: ConversationItemProps) {
  const shows = useShows();
  const locale = useLocale();
  const contact = conversation.contact;
  const displayName = (contact && (contact.name || contactHandle(contact))) || t("unknown");
  const unread = conversation.unread_count;
  const showDraft = !!draft && !isActive;

  // Phones have no hover: press and hold opens the menu. By a timer, because
  // iPhones send no contextmenu event.
  const holdTimer = useRef<number | undefined>(undefined);
  const touching = useRef(false);
  const held = useRef(false);
  const endHold = () => {
    window.clearTimeout(holdTimer.current);
    touching.current = false;
  };
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  const waits = !contact?.blocked_at && waitingSince(conversation, row);
  const face = (
    <button
      type="button"
      onClick={() => {
        if (held.current) held.current = false;
        else onSelect(conversation);
      }}
      onTouchStart={() => {
        touching.current = true;
        held.current = false;
        window.clearTimeout(holdTimer.current);
        holdTimer.current = window.setTimeout(() => {
          held.current = true;
          onHold(conversation);
        }, HOLD_MS);
      }}
      onTouchMove={endHold}
      onTouchEnd={endHold}
      onTouchCancel={endHold}
      onContextMenu={(e) => touching.current && e.preventDefault()}
      aria-current={isActive || undefined}
      className="flex w-full items-center gap-3.5 rounded-xl px-3 py-2.25 text-left max-lg:px-4 max-lg:py-2.5 pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
    >
      <span className={cn("relative flex size-12 shrink-0 max-lg:size-13 items-center justify-center rounded-full text-xl", avatarTint(contact?.id))}>
        {contact?.avatar_url ? (
          <img src={contact.avatar_url} alt="" className="size-full rounded-full object-cover" />
        ) : (
          avatarInitial(displayName)
        )}
        {showChannel && (
          <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-card p-0.5">
            <ChannelIcon channel={conversation.channel ?? "whatsapp"} className="block size-3.5" />
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn("truncate text-base leading-5.5 text-foreground max-lg:text-[17px]", unread > 0 && "max-lg:font-semibold")}>{displayName}</span>
          <span
            className={cn(
              "ml-auto shrink-0 text-xs max-lg:text-[13px] pointer-fine:group-hover:invisible pointer-fine:group-has-focus-visible:invisible",
              unread > 0 ? "font-medium text-primary" : "text-muted-foreground",
            )}
          >
            {conversation.last_message_at && rowTime(conversation.last_message_at, now, locale)}
          </span>
        </span>
        <span className={cn("mt-px flex items-center gap-1 text-sm leading-5 max-lg:text-[15px]", unread > 0 ? "text-foreground" : "text-muted-foreground")}>
          {row?.last_sent && unread === 0 && !showDraft && <SentTicks status={row.last_sent} />}
          {showDraft && <span className="shrink-0 font-medium text-primary">{t("draft")}</span>}
          <span className="truncate">{showDraft ? draft : conversation.last_message_text || t("noMessagesYet")}</span>
          {(pinned || unread > 0) && (
            <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
              {pinned && <Pin role="img" aria-label={t("pinned")} className="size-3.75 text-muted-foreground" />}
              {unread > 0 && (
                <span
                  aria-label={t("unreadCount", { count: unread })}
                  className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.25 text-xs font-medium text-primary-foreground"
                >
                  {unread}
                </span>
              )}
            </span>
          )}
        </span>
        <span className="mt-px flex items-center gap-1.5 text-xs leading-4.25 max-lg:mt-0.5 max-lg:text-[13px] text-muted-foreground">
          <span className="flex min-w-0 items-center">
            {row?.stage && <span className="shrink-[99] truncate">{row.stage}</span>}
            {row?.stage && <span aria-hidden className="mx-1">·</span>}
            {contact?.blocked_at
              ? <span className="font-medium text-red-700 dark:text-red-400">{t("blocked")}</span>
              : <RowStatusText status={rowStatus(conversation, row)} now={now} />}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {row && shows("list.source") && <SourceIcon row={row} />}
            {shows("list.handler") && <HandlerIcon ai={handledByAi(conversation, autoReplyOn)} />}
          </span>
        </span>
      </span>
    </button>
  );
  const actions: SwipeAction[] = [
    ...(onFollowUp && contact && !contact.blocked_at
      ? [{ key: "plan", label: t("followUp"), Icon: CalendarClock, tone: "bg-primary text-primary-foreground", run: () => onFollowUp(contact) }] : []),
    ...(onNoReplyNeeded && waits
      ? [{ key: "done", label: t("noReplyNeeded"), Icon: CheckCheck, tone: "bg-slate-600 text-white", run: () => onNoReplyNeeded(conversation) }] : []),
    { key: "more", label: t("moreActions"), Icon: Ellipsis, tone: "bg-muted text-foreground", run: () => onHold(conversation) },
  ];

  return (
    <div
      data-testid="conversation-row"
      className={cn(
        "group relative transition-colors max-lg:border-b max-lg:border-border/60 lg:rounded-xl",
        isActive ? "bg-primary-soft" : "hover:bg-muted/60 active:bg-muted/60",
      )}
    >
      {phone ? <SwipeRow actions={actions}>{face}</SwipeRow> : face}
      <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 pointer-coarse:hidden">
        {onNoReplyNeeded && waits && (
          <button
            type="button"
            onClick={() => onNoReplyNeeded(conversation)}
            aria-label={t("noReplyNeeded")}
            title={t("noReplyNeeded")}
            className={ROW_ACTION}
          >
            <CheckCheck className="size-3.5" />
          </button>
        )}
        {onMarkUnread && (
          <button
            type="button"
            onClick={() => onMarkUnread(conversation, unread === 0)}
            aria-label={t(unread > 0 ? "markRead" : "markUnread")}
            title={t(unread > 0 ? "markRead" : "markUnread")}
            className={ROW_ACTION}
          >
            {unread > 0 ? <MailOpen className="size-3.5" /> : <Mail className="size-3.5" />}
          </button>
        )}
        {shows("list.pin") && <button
          type="button"
          onClick={() => onPin(conversation)}
          aria-label={t(pinned ? "unpin" : "pin")}
          title={t(pinned ? "unpin" : "pin")}
          className={ROW_ACTION}
        >
          {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
        </button>}
      </div>
    </div>
  );
}
