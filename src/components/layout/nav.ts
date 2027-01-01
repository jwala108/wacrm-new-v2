"use client";

import {
  Bot,
  ClipboardList,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  Radio,
  ShoppingBag,
  Users,
} from "lucide-react";

import { useView } from "@/hooks/use-view";
import type { Part } from "@/lib/features/registry";
import { hrefClosed } from "@/lib/features/view";

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  part?: Part;
  /** Its other tabs. The entry opens the first one that is not shut. */
  also?: string[];
}

const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare, part: "menu.inbox" },
  { href: "/contacts", labelKey: "contacts", icon: Users, part: "menu.contacts" },
  { href: "/tasks", labelKey: "tasks", icon: ClipboardList, part: "menu.tasks" },
  { href: "/store", labelKey: "store", icon: ShoppingBag, part: "menu.store" },
  { href: "/ads", labelKey: "ads", icon: Megaphone, part: "menu.ads", also: ["/ads/reports", "/ads/audiences", "/ads/rules", "/ads/landing-pages"] },
  { href: "/broadcasts", labelKey: "campaigns", icon: Radio, part: "menu.campaigns", also: ["/drip-campaigns", "/broadcasts/templates"] },
  { href: "/agents", labelKey: "aiAgents", icon: Bot, part: "menu.ai", also: ["/automations", "/flows"] },
];

/** The pages this person has, each with the address to open. */
export function useNavEntries() {
  const { closed } = useView();
  return navItems.flatMap((item) => {
    if (item.part && closed.has(item.part)) return [];
    const open = [item.href, ...(item.also ?? [])].find((href) => !hrefClosed(closed, href));
    return open ? [{ ...item, open }] : [];
  });
}

export function isNavActive(item: NavItem, pathname: string): boolean {
  return [item.href, ...(item.also ?? [])].some((path) => pathname.startsWith(path));
}

/** On a phone these are in the bar at the bottom, in this order; the rest is under More. */
const BAR = ["/inbox", "/tasks", "/contacts", "/dashboard"];

export function splitForPhone<T extends { href: string }>(entries: T[]) {
  return {
    bar: BAR.flatMap((href) => entries.find((e) => e.href === href) ?? []),
    more: entries.filter((e) => !BAR.includes(e.href)),
  };
}
