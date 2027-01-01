"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bell, ChevronRight, LogOut, Moon, Settings, Shield, Smartphone } from "lucide-react";

import { useAgency } from "@/components/agency/use-agency";
import { splitForPhone, useNavEntries } from "@/components/layout/nav";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTheme } from "@/hooks/use-theme";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { useInstallPrompt } from "@/lib/install-prompt";
import { cn } from "@/lib/utils";

const ROW =
  "flex min-h-13 w-full items-center gap-3.5 px-4 text-left text-base outline-none active:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** On a phone: everything that is not in the bar at the bottom. */
export default function MorePage() {
  const t = useTranslations("Sidebar");
  const tMore = useTranslations("More");
  const { user, profile, account, accountRole, signOut } = useAuth();
  const { more } = splitForPhone(useNavEntries());
  const access = useAgency(user?.id);
  const showAgency = !profile?.visiting && Boolean(access?.agency || access?.isPlatformAdmin);
  const unread = useUnreadNotifications();
  const { mode, toggleMode } = useTheme();
  const name = profile?.full_name || t("defaultUser");
  const role = accountRole && t(`role${accountRole[0].toUpperCase()}${accountRole.slice(1)}`);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Group>
        <Link href="/settings?tab=account" className={cn(ROW, "py-3")}>
          <Avatar className="size-13">
            {profile?.avatar_url && <AvatarImage src={profile.avatar_url} alt="" />}
            <AvatarFallback className="bg-primary/10 text-xl font-medium text-primary">{name.charAt(0).toUpperCase()}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-semibold">{name}</span>
            <span className="block truncate text-sm text-muted-foreground">
              {[role, account?.name !== name && account?.name].filter(Boolean).join(" · ")}
            </span>
          </span>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        </Link>
      </Group>

      <HomeScreen />

      {more.length > 0 && (
        <Group>
          {more.map((item) => (
            <Row key={item.href} href={item.open} icon={item.icon} label={t(item.labelKey)} />
          ))}
        </Group>
      )}

      <Group>
        <Row href="/notifications" icon={Bell} label={tMore("notifications")} value={unread || undefined} />
        <button type="button" role="switch" aria-checked={mode === "dark"} onClick={toggleMode} className={ROW}>
          <Moon aria-hidden className="size-5.5 shrink-0 text-muted-foreground" />
          <span className="flex-1">{tMore("dark")}</span>
          <span aria-hidden className={cn("flex h-7 w-12 items-center rounded-full p-0.5 transition-colors", mode === "dark" ? "bg-primary" : "bg-input")}>
            <span className={cn("size-6 rounded-full bg-white shadow-sm transition-transform", mode === "dark" && "translate-x-5")} />
          </span>
        </button>
        <Row href="/settings" icon={Settings} label={t("menuSettings")} />
        {showAgency && <Row href="/admin" icon={Shield} label={t("admin")} />}
      </Group>

      <Group>
        <button type="button" onClick={() => void signOut()} className={ROW}>
          <LogOut aria-hidden className="size-5.5 shrink-0 text-muted-foreground" />
          {t("menuSignOut")}
        </button>
      </Group>
    </div>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">{children}</div>;
}

function Row({ href, icon: Icon, label, value }: { href: string; icon: typeof Bell; label: string; value?: number }) {
  return (
    <Link href={href} className={ROW}>
      <Icon aria-hidden className="size-5.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">{value}</span>}
      <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}

/** Opened from the home screen the CRM has no address bar, and an iPhone gives alerts only then. */
function HomeScreen() {
  const t = useTranslations("More.homeScreen");
  const install = useInstallPrompt();
  const installed = useMediaQuery("(display-mode: standalone)");
  const [steps, setSteps] = useState(false);
  if (installed) return null;
  // An iPad says it is a Mac, but no Mac has a touch screen.
  const apple = typeof navigator !== "undefined" && (/iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
  return (
    <>
      <Group>
        <button type="button" onClick={install ?? (() => setSteps(true))} className={cn(ROW, "py-3")}>
          <Smartphone aria-hidden className="size-5.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block">{t("title")}</span>
            <span className="block text-sm text-muted-foreground">{t("text")}</span>
          </span>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        </button>
      </Group>
      <Dialog open={steps} onOpenChange={setSteps}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("title")}</DialogTitle></DialogHeader>
          <ol className="list-decimal space-y-2 pl-5 text-base">
            {(["1", "2", "3"] as const).map((n) => <li key={n}>{t(`${apple ? "apple" : "other"}${n}`)}</li>)}
          </ol>
        </DialogContent>
      </Dialog>
    </>
  );
}
