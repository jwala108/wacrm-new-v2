"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import type { AccountRole } from "@/lib/auth/roles";

export interface Member {
  user_id: string;
  full_name: string | null;
  email: string | null;
  account_role: AccountRole;
  /** Set: cannot sign in, so nothing new goes to them. */
  blocked_at: string | null;
}

/** Everyone in this account, by name. */
export function useMembers(): Member[] {
  const { accountId } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void createClient()
      .from("profiles")
      .select("user_id, full_name, email, account_role, blocked_at")
      .eq("account_id", accountId)
      .order("full_name")
      .then(({ data }) => {
        if (!cancelled && data) setMembers(data as Member[]);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);
  return members;
}

/** Can answer customers now. */
export function canTakeLeads(member: Member): boolean {
  return member.account_role !== "viewer" && !member.blocked_at;
}

export function memberName(member: Member | undefined): string {
  return member?.full_name?.trim() || member?.email || "";
}

/** First names, by user id. Whoever shares one gets a letter more: "Ravi K.". */
export function shortNames(members: Member[]): Map<string, string> {
  const forms = members.map((m) => {
    const full = memberName(m);
    const [first, ...rest] = full.split(/\s+/);
    const last = rest.at(-1);
    return { id: m.user_id, full, forms: [first, last ? `${first} ${[...last][0]}.` : first, full] };
  });
  return new Map(
    forms.map((m) => {
      const free = (i: number) => forms.every((o) => o === m || o.forms[i] !== m.forms[i]);
      return [m.id, free(0) ? m.forms[0] : free(1) ? m.forms[1] : m.full];
    }),
  );
}
