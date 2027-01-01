import { afterEach, expect, it, vi } from "vitest";

import { visitTimeLeft } from "./visit";

afterEach(() => vi.unstubAllGlobals());

it("leaves a client before the database ends the visit after 12 hours", () => {
  const opened = 1_000_000;
  vi.stubGlobal("localStorage", { getItem: () => String(opened) });
  expect(visitTimeLeft(opened)).toBeLessThan(12 * 3_600_000);
  expect(visitTimeLeft(opened + 12 * 3_600_000)).toBeLessThan(0);
});
