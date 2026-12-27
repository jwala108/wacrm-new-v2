import { describe, expect, it } from "vitest";

import {
  byNewest,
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

it("sorts the newest message first, whoever waits", () => {
  const chats = [
    chat("yesterday", { last_message_at: ago(1500), last_inbound_at: ago(1500) }),
    chat("now", { last_message_at: ago(1) }),
    chat("empty", { last_message_at: undefined, created_at: ago(30) }),
  ];
  expect(chats.sort(byNewest).map((c) => c.id)).toEqual(["now", "empty", "yesterday"]);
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
