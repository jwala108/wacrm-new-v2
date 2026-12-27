"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useShows } from "@/hooks/use-view";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import { useDrafts } from "@/lib/inbox/drafts";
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
import { Search, ChevronDown, X, SquarePen, Pin, PinOff, Mail, MailOpen, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { CallButton } from "@/components/inbox/call-button";
import { ChannelIcon, HandlerIcon, SentTicks, SourceIcon } from "@/components/inbox/row-icons";
import { RowStatusText } from "@/components/inbox/row-status-text";
import { MessageSearchResults } from "@/components/inbox/message-search-results";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GatedButton } from "@/components/ui/gated-button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useChatPins } from "@/hooks/use-chat-pins";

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
  onCall: (contact: Contact) => void;
  onMarkUnread: (conversation: Conversation, unread: boolean) => void;
  onNoReplyNeeded: (conversation: Conversation) => void;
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
  onCall,
  onMarkUnread,
  onNoReplyNeeded,
}: ConversationListProps) {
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

  const clearContactFilters = useCallback(() => {
    setSelectedTagIds([]);
    setSelectedCompany(null);
  }, []);

  const hasContactFilters = selectedTagIds.length > 0 || selectedCompany !== null;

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

  return (
    // The inbox page sets the width.
    <div className="flex h-full w-full flex-col border-r border-border bg-card">
      {/* Search + Filter */}
      <div className="space-y-2 border-b border-border p-3">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={handleSearchChange}
              placeholder={t("searchPlaceholder")}
              className="border-border bg-muted pl-9 text-sm text-foreground placeholder-muted-foreground focus:border-primary/50"
            />
          </div>
          {onNewConversation && (
            <GatedButton
              variant="outline"
              size="icon"
              canAct={canSend}
              gateReason={tGate("reasons.sendMessages")}
              title={t("newMessage")}
              aria-label={t("newMessage")}
              onClick={onNewConversation}
              className="shrink-0"
            >
              <SquarePen className="h-4 w-4" />
            </GatedButton>
          )}
        </div>

        {shows("list.quick") && <div role="group" aria-label={t("quickFilters")} className="flex flex-wrap items-center gap-1.5">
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
                  "h-8 rounded-full border px-2.5 text-xs whitespace-nowrap lg:h-7",
                  on
                    ? "border-primary/40 bg-primary-soft font-medium text-primary"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {t(f.label)}
                {f.count > 0 && ` ${f.count}`}
              </button>
            );
          })}
        </div>}

        <div className="flex flex-wrap items-center gap-1">
          {shows("list.more") && <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                activeFilter ? "text-primary" : "text-muted-foreground hover:text-foreground"
              )}
            >
                {activeFilter?.label ?? t("filterMore")}
                <ChevronDown className="h-3 w-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover"
            >
              {FILTER_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={cn(
                    "text-sm",
                    filter === opt.value
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>}

          {manyChannels && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  channel ? "text-primary" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {tChannel(channel ?? "all")}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="border-border bg-popover">
                {([null, "whatsapp", "instagram", "messenger"] as const).map((c) => (
                  <DropdownMenuItem
                    key={c ?? "all"}
                    onClick={() => setChannel(c)}
                    className={cn("text-sm", c === channel ? "text-primary" : "text-popover-foreground")}
                  >
                    {c && <ChannelIcon channel={c} />}
                    {tChannel(c ?? "all")}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {tags.length > 0 && shows("list.tags") && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedTagIds.length > 0
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t("tags")}
                {selectedTagIds.length > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                    className="text-sm text-popover-foreground"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && shows("list.tags") && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex max-w-40 items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedCompany
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span className="truncate">{selectedCompany ?? t("company")}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                <DropdownMenuItem
                  onClick={() => setSelectedCompany(null)}
                  className={cn(
                    "text-sm",
                    selectedCompany === null
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {t("allCompanies")}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setSelectedCompany(co)}
                    className={cn(
                      "text-sm",
                      selectedCompany === co
                        ? "text-primary"
                        : "text-popover-foreground"
                    )}
                  >
                    <span className="truncate">{co}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {hasContactFilters && (
          <div className="flex flex-wrap items-center gap-1">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleTag(id)}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag?.color ?? "var(--muted-foreground)" }}
                  />
                  <span className="max-w-24 truncate">{tag?.name ?? t("tags")}</span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {selectedCompany && (
              <button
                onClick={() => setSelectedCompany(null)}
                className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground hover:bg-muted/70"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              onClick={clearContactFilters}
              className="px-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {t("clearAll")}
            </button>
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
          <div className="flex flex-col">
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
                onCall={canSend ? onCall : undefined}
                t={t}
              />
            ))}
          </div>
        )}
        <MessageSearchResults query={search} onOpen={onOpenMessage} />
      </ScrollArea>

      <Sheet open={menuFor !== null} onOpenChange={(open) => !open && setMenuFor(null)}>
        {menuFor && (
          <SheetContent side="bottom" className="gap-1 rounded-t-2xl p-4 pb-8">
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
    </div>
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
  onCall?: (contact: Contact) => void;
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
  onCall,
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

  return (
    <div
      data-testid="conversation-row"
      className={cn(
        "group flex w-full items-center border-b border-border/60 pr-3 transition-colors hover:bg-muted/50",
        isActive && "bg-muted/70",
      )}
    >
      <div className="relative min-w-0 flex-1">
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
        className="flex w-full items-start gap-3 py-3 pr-2 pl-3 text-left pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
      >
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-foreground">
          {contact?.avatar_url ? (
            <img src={contact.avatar_url} alt="" className="size-10 rounded-full object-cover" />
          ) : (
            displayName.replace(/^@/, "").charAt(0).toUpperCase()
          )}
          {showChannel && (
            <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-card p-0.5">
              <ChannelIcon channel={conversation.channel ?? "whatsapp"} className="block size-3.5" />
            </span>
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1.5">
            <span className="truncate text-sm font-semibold text-foreground">{displayName}</span>
            {row?.stage && (
              <span className="min-w-10 shrink-[999] truncate text-xs text-muted-foreground">{row.stage}</span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-1 pl-1 text-xs text-muted-foreground pointer-fine:group-hover:invisible pointer-fine:group-has-focus-visible:invisible">
              {conversation.last_message_at && rowTime(conversation.last_message_at, now, locale)}
              {pinned && <Pin role="img" aria-label={t("pinned")} className="size-3.5 fill-current text-primary" />}
            </span>
          </span>
          <span className="mt-0.5 flex items-center gap-1 text-[13px] text-muted-foreground">
            {row?.last_sent && unread === 0 && !showDraft && <SentTicks status={row.last_sent} />}
            {showDraft && <span className="shrink-0 font-medium text-primary">{t("draft")}</span>}
            <span className="truncate">{showDraft ? draft : conversation.last_message_text || t("noMessagesYet")}</span>
            {unread > 0 && (
              <span
                aria-label={t("unreadCount", { count: unread })}
                className="ml-auto flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground"
              >
                {unread}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
            {contact?.blocked_at
              ? <span className="font-medium text-red-700 dark:text-red-400">{t("blocked")}</span>
              : <RowStatusText status={rowStatus(conversation, row)} now={now} />}
            <span className="ml-auto flex shrink-0 items-center gap-2">
              {row && shows("list.source") && <SourceIcon row={row} />}
              {shows("list.handler") && <HandlerIcon ai={handledByAi(conversation, autoReplyOn)} />}
            </span>
          </span>
        </span>
      </button>
      <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 pointer-coarse:hidden">
        {onNoReplyNeeded && !contact?.blocked_at && waitingSince(conversation, row) && (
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
      {shows("list.call") && <CallButton contact={contact} name={displayName} onCall={onCall} className="size-9 lg:size-8 xl:size-9" />}
    </div>
  );
}
