import { beforeEach, describe, expect, it, vi } from "vitest";

import { getDraft, parseDrafts, saveDraft } from "@/lib/inbox/drafts";

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

describe("drafts", () => {
  it("keeps each chat's text apart, and each member's", () => {
    saveDraft("me", "a", "Hello Asha");
    saveDraft("me", "b", "Hello Ravi");
    expect(getDraft("me", "a")).toBe("Hello Asha");
    expect(getDraft("me", "b")).toBe("Hello Ravi");
    expect(getDraft("me", "c")).toBe("");
    expect(getDraft("other", "a")).toBe("");
  });

  it("forgets a text that was sent or emptied", () => {
    saveDraft("me", "a", "Hello");
    saveDraft("me", "a", "  ");
    expect(getDraft("me", "a")).toBe("");
  });

  it("survives a broken or blocked store", () => {
    expect(parseDrafts("{oops")).toEqual({});
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    });
    expect(() => saveDraft("me", "a", "Hello")).not.toThrow();
    expect(getDraft("me", "a")).toBe("");
  });
});
