import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parseLeadRules, personRule, RECOMMENDED } from "./sharing";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const person = { st: "on", hrs: "late", lim: 10, day: 0, sh: 40 };

describe("RECOMMENDED", () => {
  it("is what the database falls back to", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/093_team_members.sql"), "utf8");
    const body = sql.split("FUNCTION public.lead_rules(")[1];
    const json = /SELECT '(\{[\s\S]*?\})'::jsonb/.exec(body)![1];
    expect(JSON.parse(json)).toEqual(RECOMMENDED);
  });

  it("is valid", () => {
    expect(parseLeadRules(RECOMMENDED, [])).toEqual(RECOMMENDED);
  });
});

describe("personRule", () => {
  it("gives leads to everyone but the owner until told otherwise", () => {
    expect(personRule(RECOMMENDED, A, "agent").st).toBe("on");
    expect(personRule(RECOMMENDED, A, "owner").st).toBe("off");
    expect(personRule({ ...RECOMMENDED, people: { [A]: { lim: 5 } } }, A, "agent").lim).toBe(5);
  });
});

describe("parseLeadRules", () => {
  const parse = (change: object) => parseLeadRules({ ...RECOMMENDED, ...change }, [A, B]);

  it("drops people who are no longer here", () => {
    const rules = parse({
      people: { [A]: person, gone: person },
      backup: "gone",
      specs: [
        { k: "City", v: " Pune ", to: B },
        { k: "City", v: "Delhi", to: "gone" },
      ],
    });
    expect(rules?.people).toEqual({ [A]: person });
    expect(rules?.backup).toBeNull();
    expect(rules?.specs).toEqual([{ k: "City", v: "Pune", to: B }]);
  });

  it.each([
    ["unknown choice", { how: "random" }],
    ["a day that closes before it opens", { from: "19:00", till: "10:00" }],
    ["no working day", { days: [] }],
    ["a wrong time zone", { tz: "Mars/Base" }],
    ["zero minutes", { alert: 0 }],
    ["a night person who is not there", { night: "one", nightWho: "gone" }],
    ["an empty special rule", { specs: [{ k: "City", v: " ", to: A }] }],
    ["a negative limit", { people: { [A]: { ...person, lim: -1 } } }],
  ])("refuses %s", (_name, change) => {
    expect(parse(change)).toBeNull();
  });
});
