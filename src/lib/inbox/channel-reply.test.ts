import { describe, expect, it } from "vitest";

import type { Message } from "@/types";
import { answerUntil, commentToAnswer, hoursLeft } from "./channel-reply";

const now = Date.parse("2026-12-25T12:00:00Z");
const message = (hoursAgo: number, extra: Partial<Message> = {}) =>
  ({ id: String(hoursAgo), sender_type: "customer", created_at: new Date(now - hoursAgo * 3_600_000).toISOString(), ...extra }) as Message;
const comment = { about: { kind: "comment", id: "c" } } as Partial<Message>;

describe("hoursLeft", () => {
  it("counts a day on WhatsApp and a week elsewhere, and no comment", () => {
    expect(hoursLeft([message(5)], "whatsapp", now)).toBe(19);
    expect(hoursLeft([message(30)], "whatsapp", now)).toBe(0);
    expect(hoursLeft([message(30), message(1, comment)], "instagram", now)).toBe(138);
    expect(hoursLeft([message(1, comment)], "instagram", now)).toBeNull();
  });
});

describe("answerUntil", () => {
  it("is a week after their last message, never on WhatsApp or when it is over", () => {
    expect(answerUntil([message(30), message(1, comment)], "instagram", now)?.toISOString()).toBe("2026-12-31T06:00:00.000Z");
    expect(answerUntil([message(1)], "whatsapp", now)).toBeNull();
    expect(answerUntil([message(200)], "messenger", now)).toBeNull();
  });
});

describe("commentToAnswer", () => {
  it("is the last thing the customer wrote, or nothing", () => {
    expect(commentToAnswer([message(3), message(2, comment), message(1, { sender_type: "agent" })])?.id).toBe("2");
    expect(commentToAnswer([message(3, comment), message(2)])).toBeNull();
  });
});
