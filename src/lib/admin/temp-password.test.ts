import { describe, expect, it } from "vitest";

import { generateTempPassword } from "./temp-password";

const PATTERN =
  /^[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}-[A-HJ-NP-Za-km-z2-9]{3}$/;

describe("generateTempPassword", () => {
  it("returns XXX-XXX-XXX from the unambiguous alphabet, effectively unique", () => {
    const passwords = Array.from({ length: 200 }, () => generateTempPassword());
    for (const p of passwords) expect(p).toMatch(PATTERN);
    expect(new Set(passwords).size).toBeGreaterThanOrEqual(199);
  });
});
