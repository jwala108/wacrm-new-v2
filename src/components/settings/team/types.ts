import type { Permissions } from '@/lib/auth/permissions';
import type { AccountRole } from '@/lib/auth/roles';

/** One member as team_overview() (migration 093) gives them. */
export interface TeamMember {
  user_id: string;
  full_name: string;
  avatar_url: string | null;
  role: AccountRole;
  joined_at: string;
  blocked_at: string | null;
  permissions: Permissions;
  /** Null for people who are not admins. */
  email: string | null;
  leads: number | null;
  chats: number | null;
  tasks: number | null;
  keys: number | null;
}

/** The last 30 days of one member, from team_report(). */
export interface MemberReport {
  user_id: string;
  /** Minutes to answer, the middle one. Null: nothing answered. */
  reply: number | null;
  late: number;
  calls: number;
  won: number;
  passed: number;
  received: number;
}

export type InviteRole = Exclude<AccountRole, 'owner'>;

export interface Invitation {
  id: string;
  role: InviteRole;
  /** Null on links made before invites were for one email. */
  email: string | null;
  label: string | null;
  permissions: Permissions;
  expires_at: string;
}

export const nameOf = (m: Pick<TeamMember, 'full_name' | 'email'>): string => m.full_name || m.email || '';
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** Sends JSON and answers with the body, or throws the server's own message. */
export async function send<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data as T;
}
