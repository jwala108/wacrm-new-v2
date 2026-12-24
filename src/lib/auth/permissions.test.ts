import { describe, expect, it } from "vitest";

import { memberAllows, parsePermissions, PERMISSIONS, type Permission } from "./permissions";

const on = (role: Parameters<typeof memberAllows>[0], set = {}) =>
  PERMISSIONS.filter((k: Permission) => memberAllows(role, set, k));

describe("memberAllows", () => {
  it("gives each role its default", () => {
    expect(on("owner")).toEqual([...PERMISSIONS]);
    expect(on("admin")).toEqual([...PERMISSIONS]);
    expect(on("agent")).toEqual(["transfer"]);
    expect(on("viewer")).toEqual(["see_all"]);
  });

  it("follows the switches, but never beyond what the role may have", () => {
    const all = Object.fromEntries(PERMISSIONS.map((k) => [k, true]));
    const none = Object.fromEntries(PERMISSIONS.map((k) => [k, false]));
    expect(on("agent", all)).toEqual(PERMISSIONS.filter((k) => k !== "export"));
    expect(on("viewer", all)).toEqual(["see_all"]);
    expect(on("admin", none)).toEqual([]);
    expect(on("owner", none)).toEqual([...PERMISSIONS]);
  });
});

describe("parsePermissions", () => {
  it("takes only known switches with true or false", () => {
    expect(parsePermissions({ campaigns: true })).toEqual({ campaigns: true });
    expect(parsePermissions({ campaigns: "yes" })).toBeNull();
    expect(parsePermissions({ owner: true })).toBeNull();
    expect(parsePermissions([true])).toBeNull();
    expect(parsePermissions(null)).toBeNull();
  });
});
