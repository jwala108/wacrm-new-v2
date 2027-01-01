"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { ArrowLeft, Bell, LogOut, Settings as SettingsIcon, Shield, User } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HeaderActionsSlot } from "@/components/layout/header-actions";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { cn } from "@/lib/utils";

const pageTitles: Record<string, string> = {
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/store": "store",
  "/tasks": "tasks",
  "/ads": "ads",
  "/broadcasts": "campaigns",
  "/drip-campaigns": "campaigns",
  "/automations": "automations",
  "/flows": "flows",
  "/agents": "agents",
  "/settings": "settings",
  "/admin": "admin",
  "/more": "more",
};

/** In the bar at the bottom, so a phone needs no way back from them. */
const BAR_PAGES = ["/inbox", "/tasks", "/contacts", "/dashboard", "/more"];

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path),
  );
  return match ? match[1] : "dashboard";
}

interface HeaderProps {
  /** Adds the agency's pages to the profile menu. */
  showAgency: boolean;
}

import { useTranslations } from "next-intl";

export function Header({ showAgency }: HeaderProps) {
  const t = useTranslations("Header");
  const pathname = usePathname();
  const router = useRouter();
  const inBar = BAR_PAGES.includes(pathname);
  const { profile, signOut } = useAuth();
  const unread = useUnreadNotifications();
  const titleKey = getPageTitleKey(pathname);

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 bg-background px-4 max-lg:in-has-[[data-chat-open]]:hidden lg:border-b lg:border-border lg:px-6">
      <div className="flex min-w-0 items-center gap-2">
        {!inBar && (
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? router.back() : router.push("/more"))}
            aria-label={t("back")}
            className="-ml-2 flex size-11 items-center justify-center rounded-full text-muted-foreground active:bg-muted lg:hidden"
          >
            <ArrowLeft className="size-5.5" />
          </button>
        )}
        <h1 className={cn("truncate text-lg font-semibold text-foreground", inBar && "max-lg:text-[25px] max-lg:font-bold max-lg:tracking-tight")}>
          {t(titleKey as string)}
        </h1>
      </div>

      <div className="flex items-center gap-1 sm:gap-2">
        <Link
          href="/notifications"
          aria-label={unread > 0 ? t("unreadNotifications", { count: unread }) : t("notifications")}
          title={t("notifications")}
          className="relative flex size-11 items-center justify-center rounded-full text-muted-foreground lg:size-10 lg:rounded-md transition-colors hover:bg-muted hover:text-foreground"
        >
          <Bell className="size-5.5 lg:size-5" />
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute top-1 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-status-critical px-1 text-[10px] font-semibold text-white"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Link>
        <HeaderActionsSlot />
        {/* On a phone both are under More. */}
        <div className="contents max-lg:hidden">
        <ModeToggle />

        <DropdownMenu>
        <DropdownMenuTrigger
          className="flex items-center gap-2 rounded-md px-1 py-1 transition-colors hover:bg-muted/70 focus:bg-muted/70 focus:outline-none data-popup-open:bg-muted/70 sm:gap-3 sm:pl-1 sm:pr-3"
          aria-label={t("openAccountMenu")}
        >
          <Avatar className="size-8">
            {profile?.avatar_url ? (
              <AvatarImage
                src={profile.avatar_url}
                alt={profile.full_name ?? t("defaultAvatar")}
              />
            ) : null}
            <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
              {initial}
            </AvatarFallback>
          </Avatar>
          <span className="hidden text-sm font-medium text-foreground sm:inline">
            {profile?.full_name ?? t("defaultUser")}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={6}
          className="min-w-56 bg-popover text-popover-foreground ring-border"
        >
          <div className="px-2 py-1.5">
            <p className="truncate text-sm font-medium text-foreground">
              {profile?.full_name ?? t("defaultUser")}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {profile?.email ?? ""}
            </p>
          </div>
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem
            render={
              <Link
                href="/settings?tab=account"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <User className="size-4" />
            {t("menuProfile")}
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <Link
                href="/settings"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <SettingsIcon className="size-4" />
            {t("menuSettings")}
          </DropdownMenuItem>
          {showAgency && (
            <DropdownMenuItem
              render={
                <Link
                  href="/admin"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <Shield className="size-4" />
              {t("admin")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem
            onClick={signOut}
            className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
          >
            <LogOut className="size-4" />
            {t("menuSignOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
        </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
