"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Ellipsis } from "lucide-react";

import { isNavActive, splitForPhone, useNavEntries } from "@/components/layout/nav";
import { useDueTasks } from "@/hooks/use-due-tasks";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { cn } from "@/lib/utils";

/** The phone's menu: the pages of every day, and one door to the rest. */
export function BottomNav() {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { bar } = splitForPhone(useNavEntries());
  const badges: Record<string, { count: number; label: string }> = {
    "/inbox": { count: useTotalUnread(), label: "unreadConversations" },
    "/tasks": { count: useDueTasks(), label: "dueTasks" },
  };
  const onBar = bar.find((item) => isNavActive(item, pathname));
  const items = [
    ...bar.map((item) => ({ href: item.open, icon: item.icon, label: t(item.labelKey), on: item === onBar, badge: badges[item.href] })),
    { href: "/more", icon: Ellipsis, label: t("more"), on: !onBar, badge: undefined },
  ];
  return (
    <nav
      data-testid="bottom-nav"
      aria-label={t("primaryNav")}
      className="shrink-0 border-t border-border bg-card pb-[env(safe-area-inset-bottom,0px)]"
    >
      <ul className="flex h-14">
        {items.map(({ href, icon: Icon, label, on, badge }) => (
          <li key={href} className="min-w-0 flex-1">
            <Link
              href={href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                on ? "text-primary" : "text-muted-foreground",
              )}
            >
              <span className="relative">
                <Icon aria-hidden className="size-6" strokeWidth={on ? 2.25 : 1.75} />
                {badge && badge.count > 0 && (
                  <span className="absolute -top-1 left-3.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-none text-primary-foreground ring-2 ring-card">
                    <span aria-hidden>{badge.count > 99 ? "99+" : badge.count}</span>
                    <span className="sr-only">{t(badge.label, { count: badge.count })}</span>
                  </span>
                )}
              </span>
              <span className="max-w-full truncate px-0.5">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
