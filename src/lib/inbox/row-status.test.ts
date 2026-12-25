import { describe, expect, it } from "vitest";

import {
  byUrgency,
  dialLink,
  handledByAi,
  pinnedFirst,
  rowStatus,
  shortAge,
  type InboxRow,
} from "@/lib/inbox/row-status";
import type { Conversation } from "@/types";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const chat = (id: string, over: Partial<Conversation> = {}) =>
  ({ id, status: "open", unread_count: 0, created_at: ago(9999), last_message_at: ago(60), ...over }) as Conversation;
const row = (over: Partial<InboxRow> = {}): InboxRow => ({
  waiting_since: null,
  next: { kind: "none" },
  stage: null,
  need: null,
  source: "direct",
  check_source: false,
  meta_event: null,
  event_to: null,
  last_sent: null,
  ...over,
});

describe("rowStatus", () => {
  it("puts an unanswered customer before the next step", () => {
    const next = { kind: "late", at: ago(5) } as const;
    expect(rowStatus(chat("a"), row({ waiting_since: ago(10), next }))).toEqual({ kind: "reply", at: ago(10) });
    expect(rowStatus(chat("a"), row({ next }))).toEqual(next);
  });

  it("goes by the chat's own columns until its row is there", () => {
    expect(rowStatus(chat("a", { last_inbound_at: ago(3) }), undefined)).toEqual({ kind: "reply", at: ago(3) });
    expect(rowStatus(chat("a"), undefined)).toEqual({ kind: "none" });
  });
});

it("sorts the longest wait first, then what is late, then the newest", () => {
  const rows = {
    newWait: row({ waiting_since: ago(5) }),
    oldWait: row({ waiting_since: ago(500) }),
    late: row({ next: { kind: "late", at: ago(900) } }),
    needs: row({ next: { kind: "needs_you", at: ago(100), reason: "no_contact", detail: null } }),
    planned: row({ next: { kind: "date", at: ago(-100) } }),
  };
  const chats = [
    chat("planned", { last_message_at: ago(90) }),
    chat("needs"),
    chat("quiet", { last_message_at: ago(20) }),
    chat("newWait"),
    chat("late"),
    chat("oldWait"),
  ];
  expect(chats.sort(byUrgency(rows)).map((c) => c.id)).toEqual(["oldWait", "newWait", "late", "needs", "quiet", "planned"]);
});

it("shortens ages", () => {
  expect([0, 59, 60, 1439, 1440, 4400].map((m) => shortAge(ago(m), NOW, "en"))).toEqual(["1m", "59m", "1h", "23h", "1d", "3d"]);
});

it("knows who answers", () => {
  expect(handledByAi(chat("a"), true)).toBe(true);
  expect(handledByAi(chat("a"), false)).toBe(false);
  expect(handledByAi(chat("a", { ai_autoreply_disabled: true }), true)).toBe(false);
  expect(handledByAi(chat("a", { assigned_agent_id: "x" }), true)).toBe(false);
});

it("dials with the country code", () => {
  expect(dialLink("91 98765-43210")).toBe("tel:+919876543210");
  expect(dialLink("")).toBeNull();
  expect(dialLink(undefined)).toBeNull();
});

describe("pinnedFirst", () => {
  it("lifts pinned chats and keeps the order inside both parts", () => {
    const list = ["a", "b", "c", "d"].map((id) => chat(id));
    expect(pinnedFirst(list, new Set(["d", "b", "gone"])).map((c) => c.id)).toEqual(["b", "d", "a", "c"]);
  });
});
