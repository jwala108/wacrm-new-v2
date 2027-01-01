"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Ban } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAgency } from "@/components/agency/use-agency";
import { useFollowVisit, VisitBar } from "@/components/agency/visit-bar";
import { OwnPasswordDialog } from "@/components/settings/own-password-dialog";
import { Button } from "@/components/ui/button";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { useView, ViewProvider } from "@/hooks/use-view";
import { PageGate, PreviewBar } from "@/components/layout/page-gate";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { BottomNav } from "@/components/layout/bottom-nav";
import { usePhone } from "@/hooks/use-media-query";
// Listens for the browser's offer before More is opened.
import "@/lib/install-prompt";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, profile, loading, accountStatus, signOut } = useAuth();
  const router = useRouter();
  const t = useTranslations("DashboardShell");
  const tAccess = useTranslations("AccountAccess");

  const phone = usePhone();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  const access = useAgency(user?.id);
  // Inside a client's CRM the bar above is the way back.
  const showAgency = !profile?.visiting && Boolean(access?.agency || access?.isPlatformAdmin);
  useFollowVisit();
  const { preview } = useView();
  const bars = Number(profile?.visiting === true) + Number(preview !== null);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  // The platform admin disabled this account, or its admin blocked this
  // member: RLS denies everything, so
  // the app would render empty and refuse every save. Say so instead.
  if (accountStatus === "blocked" || accountStatus === "member_blocked") {
    const member = accountStatus === "member_blocked";
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-border bg-card p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-destructive/10">
            <Ban className="h-6 w-6 text-destructive" />
          </div>
          <h1 className="text-xl font-semibold text-foreground">
            {tAccess(member ? "memberBlockedTitle" : "blockedTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">{tAccess(member ? "memberBlockedBody" : "blockedBody")}</p>
          <Button variant="outline" className="w-full" onClick={() => void signOut()}>
            {tAccess("signOut")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn(
        "flex h-dvh flex-col bg-background",
        // What stands above and below the page. An open chat has the whole phone.
        "[--bars:calc(7rem+env(safe-area-inset-bottom,0px))] max-lg:has-[[data-chat-open]]:[--bars:0rem] lg:[--bars:3.5rem]",
      )} style={{ "--visit-bar": `${bars * 2.75}rem` } as CSSProperties}>
      {access?.tempPassword && access.ownLogin && !profile?.visiting && <OwnPasswordDialog loginAt={user.last_sign_in_at ?? ""} />}
      <VisitBar />
      <PreviewBar />
      {/* A transform makes the fixed menu start below the bar, not at the top of the window. */}
      <div className={cn("flex min-h-0 flex-1 overflow-hidden", bars > 0 && "transform-gpu")}>
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      {/* Desktop alerts for new customer messages (opt-in via Settings →
          Your profile). Headless — renders nothing. */}
      <BrowserNotificationsListener />
      {!phone && <Sidebar open={sidebarOpen} onOpen={() => setSidebarOpen(true)} onClose={closeSidebar} showAgency={showAgency} />}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header showAgency={showAgency} />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          <PageGate>{children}</PageGate>
        </main>
        {phone && <div className="contents in-has-[[data-chat-open]]:hidden"><BottomNav /></div>}
      </div>
      </div>
    </div>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <ViewProvider>
        <DashboardShellInner>{children}</DashboardShellInner>
      </ViewProvider>
    </AuthProvider>
  );
}
