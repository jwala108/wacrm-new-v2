"use client";

import { Fragment, useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from "react";
import { useShows } from "@/hooks/use-view";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import type {
  Conversation,
  Message,
  MessageReaction,
  Contact,
  MessageTemplate,
  Profile,
  InteractiveMessagePayload,
} from "@/types";
import {
  MessageSquare,
  ChevronDown,
  UserPlus,
  ArrowLeftRight,
  Hand,
  Undo2,
  CalendarClock,
  CheckCheck,
  ArrowLeft,
  RefreshCw,
  PanelRightOpen,
  PanelRightClose,
} from "lucide-react";
import { format, isToday, isYesterday } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MessageBubble } from "./message-bubble";
import { AdCard, useAdClicks } from "./ad-card";
import { FormCard, useLeadForms } from "./form-card";
import { ChannelIcon } from "./row-icons";
import { MessageActions } from "./message-actions";
import { MediaLightbox } from "./media-lightbox";
import { collectMediaGallery } from "@/lib/media/gallery";
import {
  MessageComposer,
  type ComposerHandle,
  CHAT_MEDIA_BUCKET,
  type SendMediaPayload,
} from "./message-composer";
import { deleteAccountMedia } from "@/lib/storage/upload-media";
import { TemplatePicker } from "./template-picker";
import { TransferDialog } from "@/components/leads/transfer-dialog";
import { leadChanged } from "@/lib/leads/transfer";
import { BlockedBar, ChatMenu } from "./block-menu";
import { AiThreadBanner } from "./ai-thread-banner";
import { ChatStrip } from "./chat-strip";
import { LeadNoteBox, useLeadNotes } from "./lead-notes";
import { CommentMenu } from "./comment-menu";
import { OldMessages } from "./old-messages";
import { buildReplyPreview } from "./reply-quote";
import {
  renderTemplateBody,
  templateHeaderMediaUrl,
} from "@/lib/whatsapp/template-body";
import {
  matchMessageTemplate,
  templateNamesInMessages,
} from "@/lib/whatsapp/template-message-view";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import { answerUntil, commentToAnswer, hoursLeft } from "@/lib/inbox/channel-reply";
import { resolveAssignmentResult } from "@/lib/inbox/assignment";
import { fetchOlderMessagePage } from "@/lib/inbox/message-history";
import {
  businessReactionOn,
  withBusinessReaction,
} from "@/lib/inbox/business-reaction";
import { toast } from "sonner";
import { ChatLeadScore } from "@/components/leads/lead-score";
import { CallButton } from "@/components/inbox/call-button";
import { useCan } from "@/hooks/use-can";
import { avatarInitial, avatarTint } from "@/lib/inbox/avatar-tint";
import { shortAge, type InboxRow } from "@/lib/inbox/row-status";
import { ScheduleFollowUp } from "@/components/drip/next-follow-up";
import { Button } from "@/components/ui/button";
import {
  confirmedSendUpdate,
  isTempMessage,
  newTempMessageId,
} from "@/lib/inbox/optimistic-messages";

const MESSAGE_PAGE_SIZE = 200;
const JUMP_PAGE_SIZE = 1000;

interface ReplyDraft {
  id: string;
  authorLabel: string;
  preview: string;
}

interface MessageThreadProps {
  /** A search result to show: scrolled to and marked once it is loaded. */
  jumpTo?: { conversationId: string; messageId: string } | null;
  onJumped?: () => void;
  conversation: Conversation | null;
  contact: Contact | null;
  messages: Message[];
  onMessagesLoaded: (messages: Message[], conversationId: string) => void;
  onOlderMessagesLoaded?: (messages: Message[]) => void;
  onNewMessage: (message: Message) => void;
  onUpdateMessage: (id: string, updates: Partial<Message>) => void;
  onAssignChange: (
    conversationId: string,
    assignedAgentId: string | null,
  ) => void;
  /**
   * On mobile, the thread is shown full-screen with the conversation list
   * hidden. This callback lets the page deselect the active conversation
   * and reveal the list again. Rendered as a back-arrow in the header on
   * mobile only.
   */
  onBack?: () => void;
  /**
   * Increment to force the messages + reactions fetch effects to refire.
   * Parent bumps this on realtime reconnect / tab visibility → visible
   * so the open thread catches up on any events sent while the WS was
   * disconnected or the tab was throttled. Optional so existing callers
   * keep working.
   */
  resyncToken?: number;
  /**
   * Fired by the manual-refresh button in the thread header. The parent
   * typically bumps the same `resyncToken` it controls — this gives the
   * user a way to force a refetch when they suspect realtime missed an
   * event (or they're impatient). Optional so existing callers keep
   * working; the button is only rendered when this is provided.
   */
  onRefresh?: () => void;
  /**
   * Desktop-only contact-panel toggle. The page owns the open/closed
   * state (it's the one that renders the sidebar), so the thread just
   * reflects it and asks the page to flip it. Both optional so existing
   * callers keep working; the toggle button only renders when
   * `onToggleContactPanel` is wired up.
   */
  contactPanelOpen?: boolean;
  onToggleContactPanel?: () => void;
  /** Set on a phone, where the contact panel opens from the name. */
  onOpenLead?: () => void;
  /** Chats with news besides this one, beside the way back on a phone. */
  unreadElsewhere?: number;
  /** The lead's stage as the list shows it. */
  stage?: string | null;
  onLeadChanged?: () => void;
  /** The next follow-up, for the button in the top row. */
  next?: InboxRow["next"];
  /** The customer waits for an answer. */
  waiting?: boolean;
  now?: number;
  onCall?: (contact: Contact) => void;
  onNoReplyNeeded?: () => void;
}

function formatDateSeparator(dateStr: string, t: ReturnType<typeof useTranslations>, locale: string): string {
  const date = new Date(dateStr);
  if (isToday(date)) return t("today");
  if (isYesterday(date)) return t("yesterday");
  return date.toLocaleDateString(locale, { month: "long", day: "numeric", year: "numeric" });
}

function groupMessagesByDate(messages: Message[]) {
  const groups: { date: string; messages: Message[] }[] = [];
  let currentDate = "";

  for (const msg of messages) {
    const day = format(new Date(msg.created_at), "yyyy-MM-dd");
    if (day !== currentDate) {
      currentDate = day;
      groups.push({ date: msg.created_at, messages: [msg] });
    } else {
      groups[groups.length - 1].messages.push(msg);
    }
  }

  return groups;
}

const isOurs = (m: Message) => m.sender_type === "agent" || m.sender_type === "bot";

/** Closer to the newest message than this, the chat follows along. */
const NEAR_BOTTOM_PX = 80;

/** Round buttons of the top row. */
const TOP_BUTTON = "tap size-10 border-0 text-muted-foreground hover:bg-muted hover:text-foreground sm:size-10";
const TOP_PILL =
  "tap inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground @2xl:px-3.5";

export function MessageThread({
  conversation,
  contact,
  messages,
  onMessagesLoaded,
  onOlderMessagesLoaded,
  onNewMessage,
  onUpdateMessage,
  onAssignChange,
  onBack,
  resyncToken = 0,
  onRefresh,
  contactPanelOpen,
  onToggleContactPanel,
  onOpenLead,
  unreadElsewhere = 0,
  stage,
  onLeadChanged,
  next,
  waiting = false,
  now = 0,
  onCall,
  onNoReplyNeeded,
  jumpTo,
  onJumped,
}: MessageThreadProps) {
  const t = useTranslations("Inbox.messageThread");
  const locale = useLocale();
  const canSend = useCan("send-messages");
  const tTimer = useTranslations("Inbox.sessionTimer");
  const tChannel = useTranslations("Inbox.channel");
  const tQuote = useTranslations("Inbox.replyQuote");

  const { user, accountId, canManageMembers, canEditSettings } = useAuth();
  const shows = useShows();
  const canTransfer = useCan("transfer");
  // What was just changed here, until the list is read again.
  const [justSet, setJustSet] = useState<{ contactId: string; blocked: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const composerRef = useRef<ComposerHandle>(null);
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Follows the newest message only for somebody who is at the bottom, so
  // that older messages can be read in peace.
  const followRef = useRef(true);
  const scrollAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const [olderPages, setOlderPages] = useState<{
    conversationId: string;
    hasOlder: boolean;
  } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [schedulingFollowUp, setSchedulingFollowUp] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesVersion, setProfilesVersion] = useState(0);
  const [reactions, setReactions] = useState<MessageReaction[]>([]);
  const [sentTemplates, setSentTemplates] = useState<MessageTemplate[]>([]);
  const sentTemplateNames = useMemo(
    () => templateNamesInMessages(messages).join("\n"),
    [messages],
  );
  useEffect(() => {
    if (!sentTemplateNames) return;

    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("message_templates")
        .select("*")
        .in("name", sentTemplateNames.split("\n"));

      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch sent templates:", error);
        return;
      }
      setSentTemplates((data as MessageTemplate[]) ?? []);
    })();

    return () => {
      cancelled = true;
    };
  }, [sentTemplateNames]);
  const [picked, setReplyTo] = useState<ReplyDraft | null>(null);
  // The comment somebody chose not to answer, to write a message instead.
  const [skippedComment, setSkippedComment] = useState<string | null>(null);
  const [privately, setPrivately] = useState(false);
  // Which attachment the media viewer is showing. Lives here rather than in
  // the bubble so the viewer can page through every image/video in the
  // thread (issue #373). Paired with the conversation it belongs to and read
  // back through that check below, so switching threads closes the viewer
  // without an effect racing the messages refetch.
  const [openMedia, setOpenMedia] = useState<{
    conversationId: string;
    messageId: string;
  } | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    const supabase = createClient();
    supabase
      .from("profiles")
      .select("*")
      .eq("account_id", accountId)
      .order("full_name")
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("Failed to fetch profiles:", error);
          return;
        }
        setProfiles((data as Profile[]) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [profilesVersion, accountId]);

  const channel = conversation?.channel ?? "whatsapp";
  const onWhatsApp = channel === "whatsapp";
  // Instagram and Messenger tell no number: nothing goes there by WhatsApp.
  const hasWhatsApp = Boolean(contact?.phone || contact?.wa_user_id);

  // How long an answer is still allowed
  const sessionInfo = useMemo(() => {
    if (!messages.length) {
      // Still loading: the last message of the customer tells enough.
      const last = conversation?.last_inbound_at;
      return { expired: onWhatsApp && !!last && hoursLeft([{ sender_type: "customer", created_at: last } as Message], channel) === 0, remaining: "" };
    }
    const left = hoursLeft(messages, channel);
    if (left === null) return { expired: true, remaining: tTimer("noCustomerMessages") };
    if (left === 0) return { expired: true, remaining: tTimer("expired") };
    return {
      expired: false,
      remaining: left > 24 ? tTimer("xdRemaining", { days: Math.floor(left / 24) }) : tTimer("xhRemaining", { hours: left }),
    };
  }, [messages, channel, conversation?.last_inbound_at, onWhatsApp, tTimer]);

  // Store latest callback in a ref so fetchMessages doesn't need to
  // depend on `onMessagesLoaded` — otherwise parent re-renders cause
  // fetchMessages to change → useEffect re-fires → refetch → realtime
  // UPDATE on conversations.unread_count → parent re-renders → LOOP.
  // The ref is written inside an effect so the mutation doesn't happen
  // during render (React 19 refs rule); consumers only read `.current`
  // inside the async fetch completion, which runs after the render.
  const onMessagesLoadedRef = useRef(onMessagesLoaded);
  useEffect(() => {
    onMessagesLoadedRef.current = onMessagesLoaded;
  });

  const conversationId = conversation?.id;
  const hasUnread = (conversation?.unread_count ?? 0) > 0;
  // How many were unread when the chat was opened; the count itself goes to
  // zero right after.
  const [opened, setOpened] = useState<{ id?: string; unread: number }>({ unread: 0 });
  if (opened.id !== conversationId) setOpened({ id: conversationId, unread: conversation?.unread_count ?? 0 });
  const openedUnread = opened.id === conversationId ? opened.unread : 0;
  const openedUnreadRef = useRef(openedUnread);
  useEffect(() => {
    openedUnreadRef.current = openedUnread;
  });
  const [unreadLine, setUnreadLine] = useState<{ conversationId: string; messageId: string; count: number } | null>(null);
  useEffect(() => setUnreadLine(null), [conversationId]);
  const hasOlderMessages =
    !!olderPages && olderPages.conversationId === conversationId && olderPages.hasOlder;

  const mediaMessageId =
    openMedia && openMedia.conversationId === conversationId
      ? openMedia.messageId
      : null;
  const handleMediaChange = useCallback(
    (messageId: string | null) => {
      setOpenMedia(
        messageId && conversationId ? { conversationId, messageId } : null,
      );
    },
    [conversationId],
  );

  // Fetch messages whenever the selected conversation changes. Kept
  // separate from the unread-reset effect so that incoming messages
  // arriving while the thread is open don't trigger a full refetch —
  // they only flip hasUnread, which only the reset effect listens to.
  useEffect(() => {
    if (!conversationId) return;

    const supabase = createClient();
    let cancelled = false;

    (async () => {
      setLoading(true);

      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(MESSAGE_PAGE_SIZE);

      if (cancelled) return;

      if (error) {
        console.error("Failed to fetch messages:", error);
        setOlderPages((prev) => (prev?.conversationId === conversationId ? prev : { conversationId, hasOlder: false }));
      } else {
        const newestPage = ((data ?? []) as Message[]).slice().reverse();
        const unread = openedUnreadRef.current;
        if (unread > 0 && newestPage.length > 0 && !isOurs(newestPage[newestPage.length - 1])) {
          const theirs = newestPage.filter((m) => !isOurs(m));
          const first = theirs[Math.max(0, theirs.length - unread)];
          // Only once: a later refetch must not move the line.
          openedUnreadRef.current = 0;
          setOpened({ id: conversationId, unread: 0 });
          setUnreadLine({ conversationId, messageId: first.id, count: unread });
        }
        setOlderPages({
          conversationId,
          hasOlder: newestPage.length === MESSAGE_PAGE_SIZE,
        });
        onMessagesLoadedRef.current(newestPage, conversationId);
      }

      if (!cancelled) setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus —
    // realtime is best-effort and any message events sent while the WS
    // was disconnected or throttled are otherwise lost.
  }, [conversationId, resyncToken]);

  const loadOlderMessages = useCallback(async () => {
    const oldest = messages.find((m) => !isTempMessage(m));
    if (!conversationId || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const { data, error } = await fetchOlderMessagePage(
        createClient(),
        conversationId,
        oldest,
        MESSAGE_PAGE_SIZE,
      );
      if (error) {
        console.error("Failed to fetch older messages:", error);
        toast.error(t("loadOlderFailed"));
        return;
      }
      const olderPage = ((data ?? []) as Message[]).slice().reverse();
      setOlderPages({
        conversationId,
        hasOlder: olderPage.length === MESSAGE_PAGE_SIZE,
      });
      const knownIds = new Set(messages.map((m) => m.id));
      const el = scrollRef.current;
      if (el && olderPage.some((m) => !knownIds.has(m.id))) {
        scrollAnchorRef.current = {
          scrollHeight: el.scrollHeight,
          scrollTop: el.scrollTop,
        };
      }
      onOlderMessagesLoaded?.(olderPage);
    } finally {
      setLoadingOlder(false);
    }
  }, [conversationId, loadingOlder, messages, onOlderMessagesLoaded, t]);

  // A search result: load back to it, then show it.
  const [markedId, setMarkedId] = useState<string | null>(null);
  const jumpId =
    jumpTo && jumpTo.conversationId === conversationId && !loading ? jumpTo.messageId : null;
  const messagesReady = messages.length > 0;
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  });
  useEffect(() => {
    const oldest = messagesRef.current.find((m) => !isTempMessage(m));
    if (!jumpId || !conversationId || !messagesReady || !oldest) return;
    if (messagesRef.current.some((m) => m.id === jumpId)) return;
    let cancelled = false;
    void (async () => {
      // Page by page back to the message, then into the thread in one go.
      let older: Message[] = [];
      let hasOlder = true;
      while (hasOlder && !older.some((m) => m.id === jumpId)) {
        const { data, error } = await fetchOlderMessagePage(
          createClient(),
          conversationId,
          older[0] ?? oldest,
          JUMP_PAGE_SIZE,
        );
        if (cancelled) return;
        if (error) break;
        const page = ((data ?? []) as Message[]).slice().reverse();
        older = [...page, ...older];
        hasOlder = page.length === JUMP_PAGE_SIZE;
      }
      if (!older.some((m) => m.id === jumpId)) {
        toast.error(t("jumpFailed"));
        onJumped?.();
        return;
      }
      setOlderPages({ conversationId, hasOlder });
      onOlderMessagesLoaded?.(older);
    })();
    return () => {
      cancelled = true;
    };
  }, [jumpId, conversationId, messagesReady, onJumped, onOlderMessagesLoaded, t]);

  // After the scroll to the bottom that new messages cause.
  useEffect(() => {
    if (!jumpId) return;
    const found = document.getElementById(`message-${jumpId}`);
    if (!found) return;
    followRef.current = false;
    found.scrollIntoView({ block: "center" });
    setMarkedId(jumpId);
    onJumped?.();
  }, [jumpId, messages, onJumped]);

  useEffect(() => {
    if (!markedId) return;
    const timer = window.setTimeout(() => setMarkedId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [markedId]);

  // Reactions fetch — pulls the current state from the DB. Kept separate
  // from the channel subscription below so a `resyncToken` bump just
  // refetches the rows without also tearing down and rebuilding the
  // realtime channel.
  useEffect(() => {
    if (!conversationId) {
      setReactions([]);
      return;
    }
    const supabase = createClient();
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("message_reactions")
        .select("*")
        .eq("conversation_id", conversationId);
      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch reactions:", error);
        return;
      }
      setReactions((data as MessageReaction[]) ?? []);
    })();

    return () => {
      cancelled = true;
    };
  }, [conversationId, resyncToken]);

  // Reactions realtime subscription per conversation. Subscribing here
  // (not at the page level) keeps the channel scoped to the visible
  // conversation and avoids cross-conversation chatter on a busy inbox.
  useEffect(() => {
    if (!conversationId) return;
    const supabase = createClient();

    const channel = supabase
      .channel(`reactions:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as MessageReaction;
          setReactions((prev) => {
            if (prev.some((r) => r.id === row.id)) return prev;
            // Swap any matching optimistic temp row for the real one so
            // the pill doesn't double up after a successful POST.
            const tempIdx = prev.findIndex(
              (r) =>
                r.id.startsWith("temp-") &&
                r.message_id === row.message_id &&
                r.actor_type === row.actor_type &&
                r.actor_id === row.actor_id,
            );
            if (tempIdx >= 0) {
              const copy = prev.slice();
              copy[tempIdx] = row;
              return copy;
            }
            return [...prev, row];
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as MessageReaction;
          setReactions((prev) => prev.map((r) => (r.id === row.id ? row : r)));
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "message_reactions",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const old = payload.old as Partial<MessageReaction>;
          if (!old?.id) return;
          setReactions((prev) => prev.filter((r) => r.id !== old.id));
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId]);

  // Clear any in-progress reply draft when the active conversation changes —
  // a quote pulled from conversation A shouldn't bleed into conversation B.
  useEffect(() => {
    setReplyTo(null);
    setPrivately(false);
  }, [conversationId]);

  // Reset the server-side unread_count to 0 whenever an unread count
  // surfaces on the active conversation — covers both (a) opening a
  // conversation that had unread messages and (b) new messages arriving
  // while the user is already viewing the thread (webhook server-bumps
  // unread_count to N+1; the realtime UPDATE propagates it into the
  // client, which re-runs this effect and flips it back to 0).
  //
  // Guarding on hasUnread prevents the eq-update loop: once unread_count
  // is 0 the condition is false, so no further UPDATE is issued.
  useEffect(() => {
    if (!conversationId || !hasUnread) return;
    const supabase = createClient();
    supabase
      .from("conversations")
      .update({ unread_count: 0 })
      .eq("id", conversationId)
      .then(({ error }) => {
        if (error) console.error("Failed to reset unread_count:", error);
      });
  }, [conversationId, hasUnread]);

  const shownRef = useRef<{ conversationId?: string; lastId?: string; lineId?: string; count: number }>({ count: 0 });
  const [away, setAway] = useState(false);
  const [arrived, setArrived] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const toBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (!el) return;
    followRef.current = true;
    setAway(false);
    setArrived(0);
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    followRef.current = near;
    setAway(!near);
    if (near) setArrived(0);
  };
  const lineId = unreadLine?.conversationId === conversationId ? unreadLine?.messageId : undefined;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const before = shownRef.current;
    const last = messages[messages.length - 1];
    const firstTime = before.conversationId !== conversationId || before.count === 0;
    shownRef.current = { conversationId, lastId: last?.id, lineId, count: messages.length };
    const anchor = scrollAnchorRef.current;
    scrollAnchorRef.current = null;
    if (anchor) {
      el.scrollTop = el.scrollHeight - anchor.scrollHeight + anchor.scrollTop;
      return;
    }
    if (firstTime || followRef.current || (last && last.id !== before.lastId && last.status === "sending")) {
      toBottom();
      // Many unread ones: start reading at the first of them.
      // In a chat kept in memory the line comes after the first paint.
      const line = lineId && lineId !== before.lineId ? document.getElementById("unread-line") : null;
      if (line) {
        const top = line.offsetTop - el.offsetTop - 60;
        if (top < el.scrollTop) {
          el.scrollTop = top;
          // A short chat fits whole and has nothing further down.
          const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
          followRef.current = near;
          setAway(!near);
        }
      }
      return;
    }
    if (last && last.id !== before.lastId) {
      const from = messages.findIndex((m) => m.id === before.lastId);
      const fresh = from < 0 ? 0 : messages.slice(from + 1).filter((m) => !isOurs(m)).length;
      setArrived((n) => n + fresh);
    }
  }, [messages, conversationId, lineId, toBottom]);
  // Photos get their height later, and the window changes its own.
  const hasThread = messages.length > 0;
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (followRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    observer.observe(el);
    return () => observer.disconnect();
  }, [conversationId, hasThread]);

  // What each message of ours asked the server to send, for "Send again".
  const requests = useRef(new Map<string, { body: Record<string, unknown>; path?: string; failed?: boolean }>());
  const post = useCallback(
    async (tempId: string) => {
      const request = requests.current.get(tempId);
      if (!request) return;
      request.failed = false;
      const failed = (reason: string) => {
        request.failed = true;
        console.error("Failed to send message:", reason);
        toast.error(t("sendFailed", { reason }));
        onUpdateMessage(tempId, { status: "failed", error_title: reason });
      };
      try {
        const res = await fetch("/api/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request.body),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) return failed(payload?.error || `HTTP ${res.status}`);
        requests.current.delete(tempId);
        // The realtime INSERT replaces the temp bubble with the saved row.
        // Until then at least "sending" is over.
        onUpdateMessage(tempId, confirmedSendUpdate(payload));
        // Outside WhatsApp the caption goes as a message of its own.
        if (!onWhatsApp && request.path && request.body.content_text) onRefresh?.();
      } catch (err) {
        failed(err instanceof Error ? err.message : t("networkError"));
      }
    },
    [onRefresh, onUpdateMessage, onWhatsApp, t],
  );
  const handleRetry = useCallback(
    (id: string) => {
      onUpdateMessage(id, { status: "sending", error_title: null });
      void post(id);
    },
    [onUpdateMessage, post],
  );
  // A failed bubble goes with the chat, and so does the file nobody got.
  useEffect(() => {
    const open = requests.current;
    return () => {
      for (const { path, failed } of open.values()) {
        if (path && failed) void deleteAccountMedia(CHAT_MEDIA_BUCKET, path).catch(() => {});
      }
      open.clear();
    };
  }, [conversationId]);

  /** Shows the message at once, then sends it. */
  const sendNow = useCallback(
    (shown: Pick<Message, "content_type"> & Partial<Message>, body: Record<string, unknown>, path?: string) => {
      if (!conversation) return;
      const id = newTempMessageId();
      setUnreadLine(null);
      onNewMessage({
        id,
        conversation_id: conversation.id,
        sender_type: "agent",
        status: "sending",
        created_at: new Date().toISOString(),
        ...shown,
      });
      requests.current.set(id, { body: { conversation_id: conversation.id, ...body }, path });
      void post(id);
    },
    [conversation, onNewMessage, post],
  );

  const handleSend = useCallback(
    (text: string, replyToId?: string) => {
      sendNow(
        {
          content_type: "text",
          content_text: text,
          reply_to_message_id: replyToId,
          about: privately ? null : messages.find((m) => m.id === replyToId)?.about,
        },
        { message_type: "text", content_text: text, reply_to_message_id: replyToId, privately },
      );
      setReplyTo(null);
    },
    [messages, privately, sendNow],
  );

  const handleSendMedia = useCallback(
    (payload: SendMediaPayload) => {
      // Documents show their filename in our own bubble (and to the
      // recipient as the Meta caption when no caption was typed); other
      // kinds use the caption as-is. Audio carries no caption.
      const contentText =
        payload.kind === "document"
          ? payload.caption || payload.filename || t("documentFallback")
          : payload.caption;
      sendNow(
        {
          content_type: payload.kind,
          content_text: contentText,
          media_url: payload.mediaUrl,
          reply_to_message_id: payload.replyToId,
        },
        {
          message_type: payload.kind,
          media_url: payload.mediaUrl,
          content_text: contentText,
          filename: payload.filename,
          reply_to_message_id: payload.replyToId,
        },
        payload.path,
      );
      setReplyTo(null);
    },
    [sendNow, t],
  );

  const handleSendInteractive = useCallback(
    (payload: InteractiveMessagePayload, replyToId?: string) => {
      // With interactive_payload the bubble shows the buttons at once,
      // same as the saved row will.
      sendNow(
        {
          content_type: "interactive",
          content_text: payload.body,
          interactive_payload: payload,
          reply_to_message_id: replyToId,
        },
        { message_type: "interactive", interactive_payload: payload, reply_to_message_id: replyToId },
      );
    },
    [sendNow],
  );

  const handleOpenTemplates = useCallback(() => {
    setTemplateModalOpen(true);
  }, []);

  const handleSendTemplate = useCallback(
    (
      template: MessageTemplate,
      values: {
        body: string[];
        headerText?: string;
        buttonParams?: Record<number, string>;
      },
    ) => {
      const renderedBody = renderTemplateBody(template.body_text, values.body);
      sendNow(
        {
          content_type: "template",
          content_text: renderedBody,
          media_url: templateHeaderMediaUrl(template) ?? undefined,
          template_name: template.name,
        },
        {
          message_type: "template",
          template_name: template.name,
          template_language: template.language,
          // Structured params drive the new send-builder path
          // (header media + URL button substitution). Body values
          // are mirrored under both shapes so the route can fall
          // back if the template row isn't found locally.
          template_message_params: {
            body: values.body,
            headerText: values.headerText,
            buttonParams: values.buttonParams,
          },
          template_params: values.body,
          content_text: renderedBody,
        },
      );
    },
    [sendNow],
  );

  // Build a quick id → Message map so reply quotes can be rendered without
  // an extra fetch — the thread already holds the full conversation.
  const messagesById = useMemo(() => {
    const map = new Map<string, Message>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  // Images + videos in the thread, in order — the set the media viewer
  // pages through with ← / →.
  const mediaGallery = useMemo(() => collectMediaGallery(messages), [messages]);

  // Bucket reactions by their target message_id for O(1) per-bubble lookup.
  const reactionsByMessageId = useMemo(() => {
    const map = new Map<string, MessageReaction[]>();
    for (const r of reactions) {
      const bucket = map.get(r.message_id);
      if (bucket) bucket.push(r);
      else map.set(r.message_id, [r]);
    }
    return map;
  }, [reactions]);

  const contactDisplayName =
    contact?.name || (contact ? contactHandle(contact) : "") || t("customer");

  // Author label for a quoted message: "You" when we sent the parent,
  // contact name when the customer sent it.
  const authorLabelFor = useCallback(
    (m: Message): string => {
      const isAgentMsg =
        m.sender_type === "agent" || m.sender_type === "bot";
      return isAgentMsg ? t("you") : contactDisplayName;
    },
    [contactDisplayName, t],
  );

  const replyDraft = useCallback(
    (msg: Message): ReplyDraft => ({
      id: msg.id,
      authorLabel: authorLabelFor(msg),
      preview: buildReplyPreview(msg, tQuote),
    }),
    [authorLabelFor, tQuote],
  );
  const handleStartReply = useCallback((msg: Message) => setReplyTo(replyDraft(msg)), [replyDraft]);

  // Whoever commented last is answered under the comment, unless chosen otherwise.
  const comment = onWhatsApp ? null : commentToAnswer(messages);
  // Nothing but comments: there is no time limit to show.
  const onlyComments = comment !== null && hoursLeft(messages, channel) === null;
  const replyTo = picked ?? (comment && comment.id !== skippedComment ? replyDraft(comment) : null);
  const answersComment = messagesById.get(replyTo?.id ?? "")?.about?.kind === "comment";

  // Single reaction-set primitive. emoji === "" removes; otherwise adds/swaps.
  // The "toggle" semantic (pill click) is computed at the call site where the
  // current reactions for the bubble are already in scope — keeps this
  // function dependency-free w.r.t. the reaction list.
  const postReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!user?.id || !conversation) {
        console.warn("[reactions] missing user or conversation");
        return;
      }
      if (messageId.startsWith("temp-")) {
        toast.error(t("waitForSending"));
        return;
      }

      const convId = conversation.id;
      const userId = user.id;
      let snapshot: MessageReaction[] = [];

      // Functional updater — captures the freshest reactions list, never a
      // stale closure. Snapshot stored for rollback on POST failure.
      setReactions((prev) => {
        snapshot = prev;
        return withBusinessReaction(prev, {
          messageId,
          conversationId: convId,
          userId,
          emoji,
          now: new Date(),
        });
      });

      try {
        const res = await fetch("/api/whatsapp/react", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message_id: messageId, emoji }),
        });
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload?.error || `HTTP ${res.status}`);
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : t("networkError");
        toast.error(t("reactionFailed", { reason }));
        setReactions(snapshot);
      }
    },
    [conversation, user?.id, t],
  );

  const adClicks = useAdClicks(contact?.id, conversation?.last_inbound_at);
  const leadForms = useLeadForms(contact?.id, conversation?.last_inbound_at, messages, hasOlderMessages);
  const leadNotes = useLeadNotes(contact?.id, conversation?.assigned_agent_id, messages, hasOlderMessages);

  const handleAssignChange = useCallback(
    async (agentId: string | null) => {
      if (!conversation) return;

      const supabase = createClient();
      const { data, error } = await supabase.rpc("assign_conversation", {
        p_conversation_id: conversation.id,
        p_agent_id: agentId,
      });

      if (error) {
        if (error.code !== "42501") console.error("Failed to update assignment:", error);
        toast.error(t(error.code === "42501" ? "withSomeoneElse" : "assignmentUpdateFailed"));
        return;
      }

      const { assignedAgentId, rejected } = resolveAssignmentResult(
        agentId,
        data as string | null,
      );
      if (rejected) {
        toast.error(t("assigneeNoLongerMember"));
        setProfilesVersion((v) => v + 1);
      }

      onAssignChange(conversation.id, assignedAgentId);
      leadChanged();
    },
    [conversation, onAssignChange, t],
  );

  if (!conversation || !contact) {
    return (
      <div className={"flex flex-1 flex-col items-center justify-center bg-chat"}>
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-card">
          <MessageSquare className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="mt-4 text-sm font-medium text-muted-foreground">
          {t("selectConversation")}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("selectConversationHint")}
        </p>
      </div>
    );
  }

  const displayName = contact.name || contactHandle(contact);
  const messageGroups = groupMessagesByDate(messages);
  const assignedAgentId = conversation.assigned_agent_id ?? null;
  const currentAssignee = profiles.find((p) => p.user_id === assignedAgentId);
  const assignLabel = assignedAgentId
    ? (currentAssignee?.full_name ?? t("assigned"))
    : t("assign");
  // The database decides; this only hides what would be refused.
  const canPass =
    canTransfer &&
    canSend &&
    (canManageMembers || (!!user && (contact.owner_id ?? assignedAgentId) === user.id));

  const canUnassign = Boolean(assignedAgentId && (assignedAgentId === user?.id || (canManageMembers && canSend)));

  const blocked = justSet?.contactId === contact.id ? justSet.blocked : Boolean(contact.blocked_at);
  const handleBlocked = (now: boolean) => {
    setJustSet({ contactId: contact.id, blocked: now });
    onRefresh?.();
  };

  const aiProps = {
    conversationId: conversation.id,
    disabled: conversation.ai_autoreply_disabled ?? false,
    handoffSummary: conversation.ai_handoff_summary,
    assignedAgentId,
    currentUserId: user?.id,
    onChange: (patch: { assigned_agent_id?: string | null }) => {
      if ("assigned_agent_id" in patch) onAssignChange(conversation.id, patch.assigned_agent_id ?? null);
    },
  };
  const followUp = shows("chat.date") && canSend && hasWhatsApp && !blocked && (
    <FollowUpButton next={next} now={now} onClick={() => setSchedulingFollowUp(true)} inStrip={Boolean(onOpenLead)} />
  );

  return (
    // `min-w-0` is load-bearing: the page already puts min-w-0 on the
    // thread's flex *wrapper* (issue #165), but this root keeps the
    // default `min-width: auto`, so a single wide message (long unbroken
    // URL/word) expands the whole thread past its flex share and the chat
    // paints on top of the contact sidebar at lg+ — outgoing bubbles get
    // clipped and the hover toolbar overlaps the Tags panel. Letting the
    // root shrink lets the bubbles' break-words / max-w caps apply.
    // Issue #257.
    <div
      className="@container relative flex min-w-0 flex-1 flex-col bg-chat"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        composerRef.current?.addFiles(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-card/90 text-base font-medium text-primary">
          {t("dropFile")}
        </div>
      )}
      <div className="flex h-16 shrink-0 items-center gap-1.5 max-lg:h-14 lg:border-b border-border bg-card px-2 sm:gap-2 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-3">
          {/* Back-to-list button — mobile only. Hidden on lg+ where the
              conversation list is always visible next to the thread. */}
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={t("backToConversations")}
              className="tap flex h-11 min-w-9 flex-shrink-0 items-center justify-center gap-0.5 rounded-full px-1 text-primary active:bg-muted lg:hidden"
            >
              <ArrowLeft className="size-6" />
              {unreadElsewhere > 0 && <span className="text-base font-medium">{unreadElsewhere > 99 ? "99+" : unreadElsewhere}</span>}
            </button>
          )}
          <div className="relative flex min-w-0 items-center gap-2.5 sm:gap-3.5">
          {onOpenLead && (
            <button
              type="button"
              onClick={onOpenLead}
              aria-label={t("leadDetailsOf", { name: displayName })}
              className="absolute inset-0 rounded-md"
            />
          )}
          <div className={cn("flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-[17px]", avatarTint(contact.id))}>
            {contact.avatar_url ? <img src={contact.avatar_url} alt="" className="size-10 object-cover" /> : avatarInitial(displayName)}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-base leading-5.25 text-foreground max-lg:text-[17px] max-lg:font-semibold">{displayName}</h2>
            <p className="flex items-center gap-1 text-[13px] leading-4.5 text-muted-foreground">
              {!onWhatsApp && <ChannelIcon channel={channel} className="size-3.5" />}
              <span className="truncate" title={contactHandle(contact) || undefined}>
                {/* The panel beside the chat has the number already. */}
                {[
                  !onOpenLead && !contactPanelOpen && contactHandle(contact) !== displayName && contactHandle(contact),
                  !onlyComments && sessionInfo.remaining,
                ].filter(Boolean).join(" · ") || (onWhatsApp ? contactHandle(contact) : tChannel(channel))}
              </span>
            </p>
          </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          {/* The panel beside the chat has the score already. */}
          {shows("chat.score") && !(contactPanelOpen && !onOpenLead) && (
            <span className="hidden @3xl:inline-flex"><ChatLeadScore contactId={contact.id} canEdit={canSend} changed={messages.length} /></span>
          )}
          {!onOpenLead && followUp}
          {/* Assign dropdown */}
          {shows("chat.assign") && <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={assignLabel}
              title={assignLabel}
              // On a phone the lead details have take and give, the menu has unassign.
              className={cn(TOP_PILL, "hidden max-w-36 sm:inline-flex", assignedAgentId && "text-foreground")}
            >
              <UserPlus className="size-4 shrink-0 @xl:hidden" />
              <span className="hidden truncate @xl:inline">{assignLabel}</span>
              <ChevronDown className="hidden size-3.5 shrink-0 @xl:block" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-44 border-border bg-popover"
            >
              {!assignedAgentId && canSend && user && (
                <DropdownMenuItem
                  onClick={() => handleAssignChange(user.id)}
                  className="text-sm text-popover-foreground"
                >
                  <Hand className="mr-2 h-3.5 w-3.5" />
                  {t("takeChat")}
                </DropdownMenuItem>
              )}
              {canPass && (
                <DropdownMenuItem
                  onClick={() => setTransferring(true)}
                  className="text-sm text-popover-foreground"
                >
                  <ArrowLeftRight className="mr-2 h-3.5 w-3.5" />
                  {t("transferLead")}
                </DropdownMenuItem>
              )}
              {canUnassign && (
                <DropdownMenuItem
                  onClick={() => handleAssignChange(null)}
                  className="text-sm text-muted-foreground"
                >
                  <Undo2 className="mr-2 h-3.5 w-3.5" />
                  {t("unassign")}
                </DropdownMenuItem>
              )}
              {assignedAgentId && !canPass && assignedAgentId !== user?.id && !canManageMembers && (
                <DropdownMenuItem disabled className="text-sm text-muted-foreground">
                  {t("withSomeone", { name: currentAssignee?.full_name ?? t("assigned") })}
                </DropdownMenuItem>
              )}
              {!canSend && !assignedAgentId && (
                <DropdownMenuItem disabled className="text-sm text-muted-foreground">
                  {t("nobodyYet")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>}
          {shows("chat.call") && <CallButton
            contact={contact}
            name={displayName}
            onCall={canSend ? onCall : undefined}
            className={TOP_BUTTON}
          />}
          {/* Contact-panel toggle — desktop only. The contact sidebar
              eats a chunk of horizontal width that crowds the thread on
              smaller laptops; this lets agents reclaim it when they just
              want to read and reply. Hidden on mobile, where the sidebar
              never renders as a permanent panel anyway. Issue #258. */}
          {onToggleContactPanel && (
            <button
              type="button"
              onClick={onToggleContactPanel}
              aria-label={
                contactPanelOpen ? t("hideContactPanel") : t("showContactPanel")
              }
              title={contactPanelOpen ? t("hideContact") : t("showContact")}
              aria-pressed={contactPanelOpen}
              className={cn(
                "hidden size-10 items-center justify-center rounded-full transition-colors hover:bg-muted hover:text-foreground lg:inline-flex",
                contactPanelOpen ? "text-primary" : "text-muted-foreground",
              )}
            >
              {contactPanelOpen ? (
                <PanelRightClose className="size-5" />
              ) : (
                <PanelRightOpen className="size-5" />
              )}
            </button>
          )}

          <ChatMenu
            contactId={contact.id}
            canBlock={shows("chat.block") && canSend && !blocked && hasWhatsApp}
            late={sessionInfo.expired}
            onDone={handleBlocked}
            testFrom={canEditSettings && shows("ai.lab") ? conversation.id : undefined}
          >
            {waiting && canSend && !blocked && onNoReplyNeeded && (
              <DropdownMenuItem onClick={onNoReplyNeeded} className="text-sm">
                <CheckCheck className="mr-1 size-3.5" />
                {t("noReplyNeeded")}
              </DropdownMenuItem>
            )}
            {shows("chat.assign") && canUnassign && (
              <DropdownMenuItem onClick={() => void handleAssignChange(null)} className="text-sm sm:hidden">
                <Undo2 className="mr-1 size-3.5" />
                {t("unassign")}
              </DropdownMenuItem>
            )}
            {/* Also when the live connection missed something. */}
            {onRefresh && (
              <DropdownMenuItem onClick={onRefresh} className="text-sm">
                <RefreshCw className="mr-1 size-3.5" />
                {t("refreshConversation")}
              </DropdownMenuItem>
            )}
          </ChatMenu>
        </div>
      </div>
      {onOpenLead && (
        <ChatStrip contactId={contact.id} stage={stage} canEdit={canSend} onChanged={onLeadChanged}>
          {followUp}
          {!blocked && canSend && <AiThreadBanner {...aiProps} part="button" />}
        </ChatStrip>
      )}

      {/* Messages Area */}
      <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} onScroll={handleScroll} role="log" aria-busy={loading} data-testid="thread" className="absolute inset-0 overflow-y-auto px-3.5 pt-2.5 pb-3 @xl:px-[5%]">
        {messages.length === 0 && (loading || olderPages?.conversationId !== conversationId) ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        ) : messages.length === 0 ? (
          <>
            {shows("thread.form") && leadForms.after.map((form) => <FormCard key={form.id} form={form} contact={contact} />)}
            <div className="flex flex-col items-center justify-center py-12">
              <p className="text-sm text-muted-foreground">{t("noMessagesYet")}</p>
              <p className="text-xs text-muted-foreground">
                {hasWhatsApp && t("sendTemplateHint")}
              </p>
            </div>
          </>
        ) : (
          <div ref={contentRef} className="space-y-3">
            {shows("thread.old") && !onWhatsApp && !hasOlderMessages && canSend && !onlyComments && (
              <OldMessages key={conversation.id} conversationId={conversation.id} done={Boolean(conversation.old_read_at)} onBrought={onRefresh} />
            )}
            {hasOlderMessages && onOlderMessagesLoaded && (
              <div className="flex justify-center">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadOlderMessages()}
                  disabled={loadingOlder}
                >
                  {loadingOlder ? t("loadingOlder") : t("loadOlder")}
                </Button>
              </div>
            )}
            {messageGroups.map((group) => (
              <div key={group.date}>
                {/* Date separator */}
                <div className="mb-3 flex items-center justify-center">
                  <span className="rounded-lg bg-bubble-in px-3 py-1 text-xs leading-4.5 font-medium text-muted-foreground shadow-xs">
                    {formatDateSeparator(group.date, t, locale)}
                  </span>
                </div>
                {/* Messages */}
                <div>
                  {group.messages.map((msg, i) => {
                    const notesBefore = leadNotes.before.get(msg.id);
                    const ad = msg.message_id ? adClicks.get(msg.message_id) : undefined;
                    const parent = msg.reply_to_message_id
                      ? messagesById.get(msg.reply_to_message_id)
                      : null;
                    const reply = parent
                      ? {
                          authorLabel:
                            parent.sender_type === "agent" || parent.sender_type === "bot"
                              ? t("you")
                              : contact?.name || contact?.phone || t("unknown"),
                          preview: buildReplyPreview(parent, tQuote),
                        }
                      : null;
                    const msgReactions = reactionsByMessageId.get(msg.id);
                    const unreadHere = lineId === msg.id;
                    const above = group.messages[i - 1];
                    const close = !!above && !unreadHere && isOurs(above) === isOurs(msg);
                    // Toggle is computed at the call site — no extra hook.
                    const handlePillToggle = (emoji: string) => {
                      const current = businessReactionOn(msgReactions, msg.id);
                      const next = current?.emoji === emoji ? "" : emoji;
                      void postReaction(msg.id, next);
                    };
                    return (
                      <Fragment key={msg.id}>
                      {shows("thread.notes") && notesBefore?.map((note) => <LeadNoteBox key={note.id} note={note} />)}
                      {shows("thread.form") && leadForms.before.get(msg.id)?.map((form) => <FormCard key={form.id} form={form} contact={contact} />)}
                      {ad && shows("thread.ad") ? <AdCard {...ad} /> : null}
                      {unreadHere && unreadLine && (
                        <div id="unread-line" className="flex justify-center pt-3">
                          <span className="rounded-full bg-bubble-in px-3.5 py-1 text-xs leading-4.5 font-medium text-foreground shadow-xs">
                            {t("unreadLine", { count: unreadLine.count })}
                          </span>
                        </div>
                      )}
                      <div
                        id={`message-${msg.id}`}
                        className={cn(
                          "rounded-lg transition-colors duration-500",
                          i > 0 || unreadHere ? (close ? "mt-0.5" : "mt-3") : undefined,
                          markedId === msg.id && "bg-primary/20",
                        )}
                      >
                      <MessageActions
                        message={msg}
                        onReply={onWhatsApp || (msg.about?.kind === "comment" && msg.sender_type === "customer")
                          ? () => handleStartReply(msg) : undefined}
                        onReact={onWhatsApp ? (emoji) => {
                          if (emoji) void postReaction(msg.id, emoji);
                        } : undefined}
                      >
                        <MessageBubble
                          message={msg}
                          template={
                            msg.content_type === "template"
                              ? matchMessageTemplate(msg, sentTemplates)
                              : null
                          }
                          reply={reply}
                          reactions={msgReactions}
                          onToggleReaction={handlePillToggle}
                          onOpenMedia={handleMediaChange}
                          sayStatus={!onWhatsApp}
                          onRetry={msg.status === "failed" && isTempMessage(msg) ? () => handleRetry(msg.id) : undefined}
                          menu={canSend && msg.about?.kind === "comment" && !msg.about.deleted && !isTempMessage(msg)
                            ? <CommentMenu message={msg} onChanged={(updates) => onUpdateMessage(msg.id, updates)} /> : undefined}
                        />
                      </MessageActions>
                      </div>
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            ))}
            {shows("thread.form") && leadForms.after.map((form) => <FormCard key={form.id} form={form} contact={contact} />)}
            {shows("thread.notes") && leadNotes.after.map((note) => <LeadNoteBox key={note.id} note={note} />)}
            {leadNotes.optedOut && (
              <p className="text-center text-xs text-muted-foreground">{t("noMarketing", { name: displayName })}</p>
            )}
          </div>
        )}
      </div>
      {away && messages.length > 0 && (
        <button
          type="button"
          onClick={() => toBottom(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth")}
          aria-label={arrived > 0 ? t("newMessages", { count: arrived }) : t("toNewest")}
          title={t("toNewest")}
          className="absolute right-4 bottom-3 z-10 flex size-10.5 items-center justify-center rounded-full bg-bubble-in text-muted-foreground shadow-md hover:text-foreground"
        >
          <ChevronDown className="size-5.5" />
          {arrived > 0 && (
            <span className="absolute -top-1.5 right-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.25 text-xs font-medium text-primary-foreground">
              {arrived}
            </span>
          )}
        </button>
      )}
      </div>

      {/* AI auto-reply banner — take over an active bot, or resume it
          after a handoff. Renders nothing unless the account has
          auto-reply configured. */}
      {!blocked && <AiThreadBanner {...aiProps} part={onOpenLead ? "note" : undefined} />}

      {/* Composer */}
      {blocked ? (
        <BlockedBar contactId={contact.id} canUnblock={canManageMembers} onDone={handleBlocked} />
      ) : <MessageComposer
        ref={composerRef}
        key={conversation.id}
        conversationId={conversation.id}
        contactId={contact.id}
        channel={channel}
        hasWhatsApp={hasWhatsApp}
        comment={answersComment ? { privately, onChange: setPrivately } : undefined}
        answerUntil={answersComment ? null : answerUntil(messages, channel)}
        sessionExpired={sessionInfo.expired && !answersComment}
        onSend={handleSend}
        onSendMedia={handleSendMedia}
        onSendInteractive={handleSendInteractive}
        onOpenTemplates={handleOpenTemplates}
        replyTo={replyTo}
        onClearReply={() => {
          setReplyTo(null);
          if (comment) setSkippedComment(comment.id);
        }}
      />}

      {transferring && (
        <TransferDialog
          contactIds={[contact.id]}
          name={displayName}
          currentId={assignedAgentId ?? contact.owner_id}
          onClose={() => setTransferring(false)}
          onDone={onRefresh}
        />
      )}

      {schedulingFollowUp && contact && (
        <ScheduleFollowUp contact={contact} onClose={() => setSchedulingFollowUp(false)} />
      )}

      <TemplatePicker
        open={templateModalOpen}
        onOpenChange={setTemplateModalOpen}
        contactName={contact?.name}
        onSelect={handleSendTemplate}
      />

      {/* Full-size viewer for the thread's images/videos. Renders nothing
          until a bubble opens it. */}
      <MediaLightbox
        items={mediaGallery}
        activeId={mediaMessageId}
        onActiveIdChange={handleMediaChange}
        contactLabel={contactDisplayName}
      />
    </div>
  );
}

/** When the next follow-up is, and the way to plan one. */
function FollowUpButton({ next, now, onClick, inStrip }: { next?: InboxRow["next"]; now: number; onClick: () => void; /** With its words, in the strip of a phone. */ inStrip?: boolean }) {
  const t = useTranslations("Inbox.messageThread");
  const locale = useLocale();
  const late = next?.kind === "late" || next?.kind === "needs_you";
  const label = late
    ? t("followUpLate", { age: shortAge(next.at, now, locale) })
    : next?.kind === "date"
      ? isToday(new Date(next.at)) ? t("today") : new Date(next.at).toLocaleDateString(locale, { day: "numeric", month: "short" })
      : null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ? t("followUpOn", { when: label }) : t("setDate")}
      title={label ? t("followUpOn", { when: label }) : t("setDate")}
      className={cn(TOP_PILL, inStrip && "border-transparent bg-muted px-3.5", label && "text-foreground", late && "text-amber-700 dark:text-amber-400")}
    >
      <CalendarClock className="size-4.25 shrink-0" />
      {label ?? <span className={cn(!inStrip && "hidden @xl:inline")}>{t("setDate")}</span>}
    </button>
  );
}
