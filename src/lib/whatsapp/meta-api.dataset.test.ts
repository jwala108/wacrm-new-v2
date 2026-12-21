import { afterEach, describe, expect, it, vi } from "vitest";

import { getOrCreateWabaDataset } from "./meta-api";

const ARGS = { wabaId: "123456", accessToken: "test-token" };

const reply = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("getOrCreateWabaDataset", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // A GET only reads, so a business that never had a dataset gets stuck.
  // Meta's POST returns the linked one, or creates it.
  it("POSTs to the WABA dataset edge and returns the id", async () => {
    const fetchMock = reply({ id: "987654321" });
    vi.stubGlobal("fetch", fetchMock);

    await expect(getOrCreateWabaDataset(ARGS)).resolves.toBe("987654321");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/123456\/dataset$/);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: "Bearer test-token" });
  });

  it("returns null when Meta answers without an id", async () => {
    vi.stubGlobal("fetch", reply({}));

    await expect(getOrCreateWabaDataset(ARGS)).resolves.toBeNull();
  });

  it("throws Meta's error so the settings screen can show it", async () => {
    vi.stubGlobal(
      "fetch",
      reply({ error: { message: "Missing permission", code: 200 } }, 403),
    );

    await expect(getOrCreateWabaDataset(ARGS)).rejects.toMatchObject({
      name: "MetaApiError",
      code: 200,
      message: "Missing permission",
    });
  });
});
