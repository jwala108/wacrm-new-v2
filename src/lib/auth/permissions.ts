import type { AccountRole } from "./roles";

/** What an owner or admin can switch on or off for one member. */
export const PERMISSIONS = [
  "see_all",
  "transfer",
  "campaigns",
  "automations",
  "delete_deals",
  "export",
] as const;
export type Permission = (typeof PERMISSIONS)[number];
/** Only what differs from the role's default. */
export type Permissions = Partial<Record<Permission, boolean>>;

/** The switches a role has at all. The owner has none: always everything. */
export const ROLE_SWITCHES: Record<AccountRole, readonly Permission[]> = {
  owner: [],
  admin: PERMISSIONS,
  agent: ["see_all", "transfer", "campaigns", "automations", "delete_deals"],
  viewer: ["see_all"],
};

/** Same rules as the SQL function member_allows() (migration 093). */
export function memberAllows(
  role: AccountRole,
  permissions: Permissions | null | undefined,
  key: Permission,
): boolean {
  if (role === "owner") return true;
  if (!ROLE_SWITCHES[role].includes(key)) return false;
  const set = permissions?.[key];
  if (typeof set === "boolean") return set;
  return role === "admin" || key === (role === "agent" ? "transfer" : "see_all");
}

/** The body of a request as Permissions, or null when it is something else. */
export function parsePermissions(value: unknown): Permissions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const ok = Object.entries(value).every(
    ([key, on]) => (PERMISSIONS as readonly string[]).includes(key) && typeof on === "boolean",
  );
  return ok ? (value as Permissions) : null;
}
