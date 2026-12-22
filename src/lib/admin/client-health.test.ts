import { describe, expect, it } from "vitest";

import { summarizeClient, type ClientHealthInput } from "./client-health";

function input(overrides: Partial<ClientHealthInput> = {}): ClientHealthInput {
  return {
    disabledAt: null,
    mustChangePassword: false,
    whatsappStatus: null,
    metaAppId: null,
    aiActive: false,
    aiAutoReply: false,
    aiRepliesThisMonth: 0,
    capiEnabled: false,
    lastCapiFailure: null,
    lastRegistrationError: null,
    lastInboundAt: null,
    ...overrides,
  };
}

describe("summarizeClient status", () => {
  it("is blocked when disabledAt is set, even with the password pending", () => {
    expect(
      summarizeClient(
        input({ disabledAt: "2026-12-01T00:00:00Z", mustChangePassword: true }),
      ).status,
    ).toBe("blocked");
  });

  it("is password_pending when the password must change", () => {
    expect(summarizeClient(input({ mustChangePassword: true })).status).toBe(
      "password_pending",
    );
  });

  it("is active otherwise", () => {
    expect(summarizeClient(input()).status).toBe("active");
  });
});

describe("summarizeClient checklist", () => {
  it("marks whatsapp only when status is 'connected'", () => {
    expect(
      summarizeClient(input({ whatsappStatus: "connected" })).checklist.whatsapp,
    ).toBe(true);
    for (const s of [null, "pending", "disconnected", "error"]) {
      expect(
        summarizeClient(input({ whatsappStatus: s })).checklist.whatsapp,
      ).toBe(false);
    }
  });

  it("derives passwordChanged, ai and metaEvents", () => {
    expect(summarizeClient(input()).checklist).toEqual({
      passwordChanged: true,
      whatsapp: false,
      ai: false,
      metaEvents: false,
    });
    expect(
      summarizeClient(
        input({ mustChangePassword: true, aiActive: true, capiEnabled: true }),
      ).checklist,
    ).toEqual({
      passwordChanged: false,
      whatsapp: false,
      ai: true,
      metaEvents: true,
    });
  });
});

describe("summarizeClient lastError", () => {
  it("prefers lastRegistrationError over lastCapiFailure", () => {
    expect(
      summarizeClient(
        input({ lastRegistrationError: "reg failed", lastCapiFailure: "capi failed" }),
      ).lastError,
    ).toBe("reg failed");
  });

  it("falls back to lastCapiFailure, then null", () => {
    expect(
      summarizeClient(input({ lastCapiFailure: "capi failed" })).lastError,
    ).toBe("capi failed");
    expect(summarizeClient(input()).lastError).toBeNull();
  });
});
