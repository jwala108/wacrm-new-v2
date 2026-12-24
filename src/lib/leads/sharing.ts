// The rules of Settings → Team members → Lead sharing. The database runs
// them (migration 093); here they are described and checked.

export interface PersonRule {
  /** Gets leads, on leave, or never. */
  st: "on" | "leave" | "off";
  /** Team hours, 9:00 to 14:00, or 14:00 to 21:00. */
  hrs: "team" | "early" | "late";
  /** Most open leads, and most new ones a day. 0: no limit. */
  lim: number;
  day: number;
  /** Part of a fixed share. */
  sh: number;
}
export const SPECIAL_KINDS = ["Service", "Language", "City", "Ad", "Tag"] as const;
export interface SpecialRule {
  k: (typeof SPECIAL_KINDS)[number];
  v: string;
  to: string;
}
export interface LeadRules {
  when: "ai" | "first";
  how: "least" | "turns" | "share";
  /** By user id; who is not in it has the usual rule, see personRule(). */
  people: Record<string, Partial<PersonRule>>;
  /** 0 is Sunday. */
  days: number[];
  from: string;
  till: string;
  tz: string;
  night: "wait" | "now" | "one";
  nightWho: string | null;
  /** Minutes without a reply. */
  alert: number;
  move: boolean;
  moveMin: number;
  tries: number;
  /** Never move after the first reply. */
  keep: boolean;
  /** Count only working hours. */
  clock: boolean;
  /** Gets the lead when nobody is left. Null: the owner. */
  backup: string | null;
  back: "away" | "same" | "new";
  /** After this many quiet days a returning lead counts as new. */
  cold: number;
  /** What a transfer by an agent needs. */
  pass: "direct" | "accept" | "admin";
  needWhy: boolean;
  specs: SpecialRule[];
}

/** Same as lead_rules() in migration 093. */
export const RECOMMENDED: LeadRules = {
  when: "ai",
  how: "least",
  people: {},
  days: [1, 2, 3, 4, 5, 6],
  from: "10:00",
  till: "19:00",
  tz: "UTC",
  night: "wait",
  nightWho: null,
  alert: 5,
  move: true,
  moveMin: 15,
  tries: 2,
  keep: true,
  clock: true,
  backup: null,
  back: "away",
  cold: 90,
  pass: "direct",
  needWhy: true,
  specs: [],
};

/** Same as lead_person() in migration 093. */
export function personRule(rules: LeadRules, userId: string, role: string): PersonRule {
  return {
    st: role === "owner" ? "off" : "on",
    hrs: "team",
    lim: 30,
    day: 0,
    sh: 0,
    ...rules.people[userId],
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const oneOf = (v: unknown, list: readonly string[]) => typeof v === "string" && list.includes(v);
const whole = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

function isTimeZone(v: unknown): boolean {
  if (typeof v !== "string") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/**
 * The rules out of a request, or null when anything in them is wrong.
 * `members`: the user ids a lead can go to. People who left since the
 * page was opened are dropped, not refused.
 */
export function parseLeadRules(value: unknown, members: string[]): LeadRules | null {
  if (!isRecord(value)) return null;
  const r = { ...RECOMMENDED, ...value } as Record<keyof LeadRules, unknown>;
  const person = (v: unknown) => (members.includes(v as string) ? (v as string) : null);

  if (
    !oneOf(r.when, ["ai", "first"]) ||
    !oneOf(r.how, ["least", "turns", "share"]) ||
    !oneOf(r.night, ["wait", "now", "one"]) ||
    !oneOf(r.back, ["away", "same", "new"]) ||
    !oneOf(r.pass, ["direct", "accept", "admin"]) ||
    ![r.move, r.keep, r.clock, r.needWhy].every((v) => typeof v === "boolean") ||
    !whole(r.alert, 1, 1440) ||
    !whole(r.moveMin, 1, 1440) ||
    !whole(r.tries, 1, 20) ||
    !whole(r.cold, 1, 3650) ||
    !TIME.test(String(r.from)) ||
    !TIME.test(String(r.till)) ||
    String(r.from) >= String(r.till) ||
    !isTimeZone(r.tz) ||
    !Array.isArray(r.days) ||
    r.days.length === 0 ||
    !r.days.every((d) => whole(d, 0, 6)) ||
    !isRecord(r.people) ||
    !Array.isArray(r.specs) ||
    r.specs.length > 50
  ) {
    return null;
  }

  const people: LeadRules["people"] = {};
  for (const [id, p] of Object.entries(r.people)) {
    if (!members.includes(id)) continue;
    if (
      !isRecord(p) ||
      !oneOf(p.st, ["on", "leave", "off"]) ||
      !oneOf(p.hrs, ["team", "early", "late"]) ||
      !whole(p.lim, 0, 100000) ||
      !whole(p.day, 0, 100000) ||
      !whole(p.sh, 0, 1000)
    ) {
      return null;
    }
    const { st, hrs, lim, day, sh } = p as unknown as PersonRule;
    people[id] = { st, hrs, lim, day, sh };
  }

  const specs: SpecialRule[] = [];
  for (const s of r.specs) {
    if (!isRecord(s) || !oneOf(s.k, SPECIAL_KINDS) || typeof s.v !== "string") return null;
    const v = s.v.trim();
    if (!v || v.length > 80) return null;
    const to = person(s.to);
    if (to) specs.push({ k: s.k as SpecialRule["k"], v, to });
  }

  const nightWho = person(r.nightWho);
  if (r.night === "one" && !nightWho) return null;

  return {
    when: r.when as LeadRules["when"],
    how: r.how as LeadRules["how"],
    people,
    days: [...new Set(r.days as number[])].sort((a, b) => a - b),
    from: r.from as string,
    till: r.till as string,
    tz: r.tz as string,
    night: r.night as LeadRules["night"],
    nightWho,
    alert: r.alert as number,
    move: r.move as boolean,
    moveMin: r.moveMin as number,
    tries: r.tries as number,
    keep: r.keep as boolean,
    clock: r.clock as boolean,
    backup: person(r.backup),
    back: r.back as LeadRules["back"],
    cold: r.cold as number,
    pass: r.pass as LeadRules["pass"],
    needWhy: r.needWhy as boolean,
    specs,
  };
}
