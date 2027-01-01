import { describe, expect, it } from "vitest";

import { splitForPhone } from "./nav";

const pages = (...hrefs: string[]) => hrefs.map((href) => ({ href }));

describe("splitForPhone", () => {
  it("puts the pages of every day in the bar, the rest under More", () => {
    const { bar, more } = splitForPhone(pages("/dashboard", "/inbox", "/contacts", "/tasks", "/store", "/ads"));
    expect(bar).toEqual(pages("/inbox", "/tasks", "/contacts", "/dashboard"));
    expect(more).toEqual(pages("/store", "/ads"));
  });

  it("leaves out a page that is closed for this person", () => {
    expect(splitForPhone(pages("/dashboard", "/inbox")).bar).toEqual(pages("/inbox", "/dashboard"));
  });
});
