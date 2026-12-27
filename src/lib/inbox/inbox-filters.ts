import { NEEDS, type Need } from "@/lib/dashboard/board";
import type { Conversation, ConversationStatus } from "@/types";

export const INBOX_FILTERS = [
  "all",
  "mine",
  "unread",
  "waiting",
  ...NEEDS,
  "unassigned",
  "expiring",
  "open",
  "pending",
  "closed",
] as const;

export type InboxFilter = (typeof INBOX_FILTERS)[number];

const WINDOW_MS = 24 * 60 * 60 * 1000;
const EXPIRING_WITHIN_MS = 2 * 60 * 60 * 1000;

export function parseInboxFilter(raw: string | null | undefined): InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as InboxFilter)
    : "all";
}

export function isAwaitingReply(c: Conversation): boolean {
  if (c.status === "closed" || !c.last_inbound_at) return false;
  if (!c.last_reply_at) return true;
  return new Date(c.last_reply_at).getTime() < new Date(c.last_inbound_at).getTime();
}

export function isWindowClosing(c: Conversation, now: number): boolean {
  if (!isAwaitingReply(c) || !c.last_inbound_at) return false;
  const closesAt = new Date(c.last_inbound_at).getTime() + WINDOW_MS;
  return closesAt > now && closesAt - now <= EXPIRING_WITHIN_MS;
}

function byOldestInbound(a: Conversation, b: Conversation): number {
  return (a.last_inbound_at ?? "").localeCompare(b.last_inbound_at ?? "");
}

export function applyInboxFilter(
  conversations: Conversation[],
  filter: InboxFilter,
  now: number,
  /** Since when a chat waits for our answer. */
  waitingSince: (c: Conversation) => string | null = (c) =>
    isAwaitingReply(c) ? (c.last_inbound_at ?? null) : null,
  /** What a chat needs from us, as the dashboard counts it. */
  needOf: (c: Conversation) => Need | null = () => null,
  /** The member who looks, for "mine". */
  me?: string,
): Conversation[] {
  switch (filter) {
    case "all":
      return conversations;
    case "mine":
      return conversations.filter((c) => c.status !== "closed" && !!me && c.assigned_agent_id === me);
    case "unread":
      return conversations.filter((c) => c.unread_count > 0);
    case "waiting":
      return conversations
        .filter((c) => waitingSince(c) !== null)
        .sort((a, b) => Date.parse(waitingSince(a)!) - Date.parse(waitingSince(b)!));
    case "reply":
    case "help":
    case "late":
    case "failed":
      return conversations.filter((c) => needOf(c) === filter);
    case "expiring":
      return conversations.filter((c) => waitingSince(c) !== null && isWindowClosing(c, now)).sort(byOldestInbound);
    case "unassigned":
      return conversations.filter((c) => c.status === "open" && !c.assigned_agent_id);
    default:
      return conversations.filter((c) => c.status === (filter as ConversationStatus));
  }
}
