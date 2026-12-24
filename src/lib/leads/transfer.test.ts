import { describe, expect, it } from "vitest";

import { spanParts, transferErrorKey } from "./transfer";

describe("spanParts", () => {
  const from = "2026-12-24T10:00:00Z";
  it.each([
    ["2026-12-24T10:00:10Z", { days: 0, hours: 0, minutes: 1 }],
    ["2026-12-24T12:45:00Z", { days: 0, hours: 2, minutes: 45 }],
    ["2026-12-27T05:30:00Z", { days: 2, hours: 19, minutes: 0 }],
  ])("until %s", (to, parts) => {
    expect(spanParts(from, to)).toEqual(parts);
  });
});

describe("transferErrorKey", () => {
  it.each([
    ["42501", "only the person who has this lead, or an admin, can transfer it", "notYours"],
    ["22023", "write a reason", "noReason"],
    ["22023", "this person cannot take leads now", "cannotTake"],
    ["P0002", "this transfer is no longer waiting", "gone"],
    ["XX000", "boom", "failed"],
  ])("%s %s", (code, message, key) => {
    expect(transferErrorKey({ code, message })).toBe(key);
  });
});
