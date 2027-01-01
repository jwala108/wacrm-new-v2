"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { BrandLogo, useBrand } from "@/components/brand/brand";
import {
  ClipboardList,
  Bot,
  Crown,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Radio,
  Settings,
  Shield,
  ShoppingBag,
  User,
  UserCog,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { useView } from "@/hooks/use-view";
import type { AccountRole } from "@/lib/auth/roles";
import type { Part } from "@/lib/features/registry";
import { hrefClosed } from "@/lib/features/view";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces — when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" — gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};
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

const bottomNavItems = [
  { href: "/settings", labelKey: "settings", icon: Settings },
];

interface SidebarProps {
  /** A drawer on a phone; on a computer the names beside the icons. */
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** Adds the agency's pages to the profile menu. */
  showAgency: boolean;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open, onOpen, onClose, showAgency }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();
  const { closed } = useView();
  const entries = navItems.flatMap((item) => {
    if (item.part && closed.has(item.part)) return [];
    const open = [item.href, ...(item.also ?? [])].find((href) => !hrefClosed(closed, href));
    return open ? [{ ...item, open }] : [];
  });
  const brand = useBrand();
  const totalUnread = useTotalUnread();
  // The mouse opens it by resting on it and closes it by leaving. The short waits
  // ignore a mouse that only passes over, or slips out for a moment.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  const [underMouse, setUnderMouse] = useState(false);
  const name = cn("truncate", !open && "lg:sr-only");
  // Only surface the account-name strip when it actually carries
  // information. A solo user's personal account is named after them
  // (the 017 signup trigger seeds it from `full_name`), so showing it
  // here would just duplicate the user name in the footer below. Once
  // the account is renamed or the user joins a shared account, the
  // name diverges and the strip becomes meaningful — that's the signal
  // we gate on. Wait for the profile fetch to settle first, otherwise
  // the strip flashes in once the row resolves (a layout jump).
  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  // Close the drawer when route changes — users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose();
    // Only pathname drives this — onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Escape closes it too.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* A click anywhere beside the open menu closes it. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:bg-transparent lg:backdrop-blur-none",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
          // Leaving closes it for a mouse, so the page's first click must not be lost here.
          underMouse && "lg:pointer-events-none",
        )}
      />

      {/* The open menu lies over the page, so nothing moves. */}
      <div aria-hidden className="hidden w-15 shrink-0 lg:block" />
      <aside
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          clearTimeout(hoverTimer.current);
          setUnderMouse(true);
          hoverTimer.current = setTimeout(onOpen, 150);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "mouse") return;
          clearTimeout(hoverTimer.current);
          hoverTimer.current = setTimeout(() => {
            setUnderMouse(false);
            onClose();
          }, 400);
        }}
        // A quick click on an icon goes to its page; the menu must not open after it.
        onClickCapture={() => clearTimeout(hoverTimer.current)}
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-border bg-card",
          "transition-transform duration-200 ease-out will-change-transform",
          // Desktop: the icons are always there.
          "lg:translate-x-0 lg:transition-[width]",
          open ? "translate-x-0 shadow-xl lg:w-60" : "-translate-x-full lg:w-15",
        )}
        aria-label={t("primaryNav")}
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4 lg:px-3.5">
          <Link href="/dashboard" onClick={onClose} title={brand.name} className="flex min-w-0 items-center gap-2">
            <BrandLogo logo={brand.logo} className="size-8" />
            <span className={cn("text-sm font-semibold text-foreground", name)}>
              {brand.name}
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <button
          type="button"
          aria-expanded={open}
          aria-label={t(open ? "narrowMenu" : "openMenu")}
          title={t(open ? "narrowMenu" : "openMenu")}
          // Under a mouse it is already opening, so a click must not shut it again.
          onClick={open && !underMouse ? onClose : onOpen}
          className={cn(
            "mt-3 hidden size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring lg:flex",
            open ? "ml-3" : "mx-auto",
          )}
        >
          <Menu className="h-4 w-4" />
        </button>

        {/* Main navigation */}
        <nav className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 lg:py-2">
          <ul className="flex flex-col gap-1">
            {entries.map((item) => {
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(item.href)) ||
                Boolean(item.also?.some((path) => pathname.startsWith(path)));

              const showUnreadDot =
                item.href === "/inbox" && totalUnread > 0 && !isActive;

              return (
                <li key={item.href}>
                  <Link
                    href={item.open}
                    onClick={onClose}
                    title={open ? undefined : t(item.labelKey as string)}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:min-h-9 lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className={cn("flex-1", name)}>{t(item.labelKey as string)}</span>
                    {showUnreadDot && (
                      <span
                        aria-label={t("unreadConversations", { count: totalUnread })}
                        className={cn("relative flex h-2 w-2", !open && "lg:absolute lg:top-1.5 lg:right-1.5")}
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="my-4 border-t border-border" />

          <ul className="flex flex-col gap-1">
            {bottomNavItems.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onClose}
                    title={open ? undefined : t(item.labelKey as string)}
                    className={cn(
                      "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:min-h-9 lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className={name}>{t(item.labelKey as string)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* User section */}
        <div className={cn("shrink-0 border-t border-border p-3", !open && "lg:px-1.5")}>
          {/* Account name display — surfaced only when the account
              name differs from the user's own name (see
              `showAccountStrip`). For a default solo account the two
              match, so we hide it to avoid duplicating the user name
              below; for renamed or shared accounts it tells the user
              which account they're acting in. */}
          {showAccountStrip && account?.name ? (
            <div className={cn("mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground", !open && "lg:hidden")}>
              <UsersRound className="size-3.5 shrink-0" />
              {/* `title=` exposes the full name on hover when it
                  gets truncated (long account names + narrow
                  sidebars). Cheap a11y win. */}
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                // Always render the chip — owners used to be
                // invisible here, which made them indistinguishable
                // from admins at a glance. Now everyone sees their
                // role (with a colour cue) regardless of tier.
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger title={open ? undefined : (profile?.full_name ?? t("defaultUser"))} className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60", !open && "lg:justify-center lg:gap-0 lg:px-0")}>
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className={cn("min-w-0 flex-1", !open && "lg:sr-only")}>
                <p className="truncate text-sm font-medium text-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=account"
                    onClick={onClose}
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
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                {t("menuSettings")}
              </DropdownMenuItem>
              {showAgency && (
                <DropdownMenuItem
                  render={
                    <Link
                      href="/admin"
                      onClick={onClose}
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
      </aside>
    </>
  );
}
