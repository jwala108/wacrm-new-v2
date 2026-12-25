import type { Channel, Message } from "@/types";

/**
 * How long the team may answer after the customer's last message. On
 * Instagram and Messenger a person has 7 days (the bot 24 hours).
 */
const WINDOW_HOURS: Record<Channel, number> = { whatsapp: 24, instagram: 7 * 24, messenger: 7 * 24 };

/** Whole hours left to answer, 0 when it is over. Null: they never sent a message. Comments open nothing. */
export function hoursLeft(messages: Message[], channel: Channel, now = Date.now()): number | null {
  const last = messages.findLast((m) => m.sender_type === "customer" && m.about?.kind !== "comment");
  if (!last) return null;
  const since = Math.floor((now - Date.parse(last.created_at)) / 3_600_000);
  return Math.max(0, WINDOW_HOURS[channel] - since);
}

/** The comment an answer belongs to when nothing else was picked: the last thing they wrote. */
export function commentToAnswer(messages: Message[]): Message | null {
  const last = messages.findLast((m) => m.sender_type === "customer");
  return last?.about?.kind === "comment" ? last : null;
}
