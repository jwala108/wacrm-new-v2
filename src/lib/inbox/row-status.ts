import { isAwaitingReply } from "@/lib/inbox/inbox-filters";
import type { Need } from "@/lib/dashboard/board";
import type { NeedReason } from "@/lib/drip/types";
import type { Conversation, MessageStatus } from "@/types";

/** What the list knows about a chat, from `inbox_rows()` (migration 092). */
export interface InboxRow {
  /** Since when the customer waits for our answer. */
  waiting_since: string | null;
  next:
    | { kind: "none" | "closed" }
    | { kind: "late" | "date"; at: string }
    | { kind: "needs_you"; at: string; reason: NeedReason; detail: string | null };
  stage: string | null;
  source: "meta" | "google" | "direct" | "added";
  /** Maybe an ad lead that Meta sent no details for. */
  check_source: boolean;
  meta_event: "sent" | "failed" | "waiting" | "pending" | null;
  event_to: "meta" | "google" | null;
  /** How far our message got, when ours is the last one. */
  last_sent: MessageStatus | null;
  need: Need | null;
}

export type InboxRows = Record<string, InboxRow>;

export type RowStatus = { kind: "reply"; at: string } | InboxRow["next"];

/** A chat too new to have a row yet goes by its own columns. */
export function waitingSince(c: Conversation, row: InboxRow | undefined): string | null {
  if (row) return row.waiting_since;
  return isAwaitingReply(c) ? (c.last_inbound_at ?? null) : null;
}

export function rowStatus(c: Conversation, row: InboxRow | undefined): RowStatus {
  const since = waitingSince(c, row);
  return since ? { kind: "reply", at: since } : (row?.next ?? { kind: "none" });
}

/** Who waits for an answer first, then what is late, then the newest chats. */
export function byUrgency(rows: InboxRows) {
  const rank = (c: Conversation) => {
    const status = rowStatus(c, rows[c.id]);
    if (status.kind === "reply") return { order: 0, at: Date.parse(status.at) };
    if (status.kind === "late" || status.kind === "needs_you") return { order: 1, at: Date.parse(status.at) };
    return { order: 2, at: -Date.parse(c.last_message_at ?? c.created_at) };
  };
  return (a: Conversation, b: Conversation) => {
    const [x, y] = [rank(a), rank(b)];
    return x.order - y.order || x.at - y.at;
  };
}

/** Pinned chats on top; both parts keep their order. */
export function pinnedFirst(chats: Conversation[], pins: ReadonlySet<string>): Conversation[] {
  return [...chats].sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)));
}

/** "5m", "12h", "3d", in the reader's language. */
export function shortAge(at: string, now: number, locale: string): string {
  const minutes = Math.max(1, Math.floor((now - Date.parse(at)) / 60_000));
  const [value, unit] =
    minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1440), "day"];
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "narrow" }).format(value);
}

/** The time for today, the day for everything before. */
export function rowTime(at: string, now: number, locale: string): string {
  const date = new Date(at);
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** The bot answers here: it is on, not paused, and nobody took the chat. */
export function handledByAi(c: Conversation, autoReplyOn: boolean): boolean {
  return autoReplyOn && !c.ai_autoreply_disabled && !c.assigned_agent_id;
}

/** "tel:" link, or null for a contact known only by username. */
export function dialLink(phone: string | null | undefined): string | null {
  const digits = phone?.replace(/\D/g, "");
  return digits ? `tel:+${digits}` : null;
}
