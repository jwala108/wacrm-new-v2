import { describe, expect, it } from "vitest";

import type { QuickReply } from "@/types";
import { matchQuickReplies, slashQuery } from "./quick-reply-list";
import { kindOfFile } from "./message-composer";

const qr = (title: string, content_text: string) => ({ id: title, kind: "text", title, content_text }) as QuickReply;

describe("quick replies after a slash", () => {
  it("looks only while one line starts with a slash", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/Pay ")).toBe("pay");
    for (const text of ["", "a /pay", "/pay\nnow", "//", "/home/user"]) expect(slashQuery(text)).toBeNull();
  });
  it("puts names that start with the words first", () => {
    const items = [qr("Address", "Ask to pay"), qr("Repay", "x"), qr("Payment", "x"), qr("Hours", "9 to 5")];
    expect(matchQuickReplies(items, "pay").map((i) => i.title)).toEqual(["Payment", "Repay", "Address"]);
  });
});

it("knows what can be attached", () => {
  const kind = (type: string) => kindOfFile(new File(["x"], "x", { type }));
  expect([kind("image/png"), kind("video/mp4"), kind("application/pdf"), kind("application/zip"), kind("")]).toEqual(["image", "video", "document", null, null]);
});
