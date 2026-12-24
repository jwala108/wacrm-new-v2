import { describe, expect, it } from "vitest";

import { placeNotes } from "./notes";

const messages = [
  { id: "m1", created_at: "2026-12-24T10:00:00Z" },
  { id: "m2", created_at: "2026-12-24T12:00:00Z" },
];
const note = (at: string) => ({ at });

describe("placeNotes", () => {
  it("puts each note before the first later message, or at the end", () => {
    const [early, mid, late] = [
      note("2026-12-24T09:00:00Z"),
      note("2026-12-24T11:00:00Z"),
      note("2026-12-24T13:00:00Z"),
    ];
    const placed = placeNotes([early, mid, late], messages, false);
    expect(placed.before.get("m1")).toEqual([early]);
    expect(placed.before.get("m2")).toEqual([mid]);
    expect(placed.after).toEqual([late]);
  });

  it("leaves out what belongs among messages that are not loaded", () => {
    expect(placeNotes([note("2026-12-24T09:00:00Z")], messages, true)).toEqual({
      before: new Map(),
      after: [],
    });
  });
});
