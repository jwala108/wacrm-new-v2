"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { useEventText } from "@/components/contacts/event-tick";
import { memberName, useMembers } from "@/hooks/use-members";
import { spanParts, type LeadHandler } from "@/lib/leads/transfer";
import { createClient } from "@/lib/supabase/client";
import type { CapiEventLog, LeadStageHistory } from "@/types";

interface Entry {
  key: string;
  at: string;
  title: string;
  text?: string;
  color: string;
}

const SHORT = 8;
const MOST = 100;

/** Everything that happened to a lead, the newest first: stages, owners, events, ads and forms. */
export function LeadHistory({ contactId, createdAt, version }: { contactId: string; createdAt: string; version: number }) {
  const t = useTranslations("LeadPanel.history");
  const tLead = useTranslations("Team.lead");
  const locale = useLocale();
  const eventText = useEventText();
  const members = useMembers();
  const [data, setData] = useState<{
    stages: LeadStageHistory[];
    events: CapiEventLog[];
    owners: LeadHandler[];
    forms: { id: string; form_name: string | null; lead_at: string }[];
    clicks: { id: string; clicked_at: string; referral: { headline?: string } | null }[];
    names: { id: string; old_name: string | null; new_name: string; quote: string; changed_at: string }[];
    colors: Map<string, string>;
  } | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const db = createClient();
    void Promise.all([
      db.from("lead_stage_history").select("*").eq("contact_id", contactId).order("changed_at", { ascending: false }).limit(MOST),
      db.from("capi_events_log").select("*").eq("contact_id", contactId).order("created_at", { ascending: false }).limit(MOST),
      db.rpc("lead_history", { p_contact_id: contactId }),
      db.from("form_leads").select("id, form_name, lead_at").eq("contact_id", contactId).order("lead_at", { ascending: false }).limit(MOST),
      db.from("ad_clicks").select("id, clicked_at, referral").eq("contact_id", contactId).order("clicked_at", { ascending: false }).limit(MOST),
      db.from("lead_stages").select("id, color"),
      db.from("contact_name_changes").select("id, old_name, new_name, quote, changed_at").eq("contact_id", contactId).order("changed_at", { ascending: false }).limit(MOST),
    ]).then(([stages, events, owners, forms, clicks, colors, names]) => {
      if (cancelled) return;
      setData({
        stages: stages.data ?? [],
        events: events.data ?? [],
        owners: (owners.data as LeadHandler[] | null) ?? [],
        forms: forms.data ?? [],
        clicks: clicks.data ?? [],
        names: names.data ?? [],
        colors: new Map((colors.data ?? []).map((s) => [s.id, s.color])),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [contactId, version]);

  if (!data) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;

  const who = (id: string | null) => memberName(members.find((m) => m.user_id === id));
  const owner = (h: LeadHandler): string => {
    const how =
      h.how === "ai" || h.how === "existing" ? null
        : h.how === "late" ? tLead("how.late", { minutes: Number(h.reason) || 0 })
          : tLead(`how.${h.how}`, { name: h.by || tLead("someone") });
    const span = h.to ? spanParts(h.from, h.to) : null;
    return [
      how,
      h.how !== "late" && h.reason && `“${h.reason}”`,
      span && t("had", { time: tLead(span.days > 0 ? "spanDays" : span.hours > 0 ? "spanHours" : "spanMinutes", span) }),
      h.messages > 0 && tLead("messages", { count: h.messages }),
      h.calls > 0 && tLead("calls", { count: h.calls }),
      h.messages + h.calls === 0 && tLead("noReply"),
    ].filter(Boolean).join(", ");
  };
  const entries: Entry[] = [
    ...data.stages.map((h) => ({
      key: h.id,
      at: h.changed_at,
      title: t("stage", { from: h.from_stage_name ?? "–", to: h.to_stage_name ?? "–" }),
      text: who(h.changed_by),
      color: data.colors.get(h.to_stage_id ?? "") ?? "#9ca3af",
    })),
    ...data.events.map((e) => ({
      key: e.id,
      at: e.created_at,
      title: eventText(e, false),
      text: e.status === "failed" ? (e.error_message ?? undefined) : undefined,
      color: e.status === "sent" ? "#059669" : e.status === "failed" ? "#dc2626" : "#f59e0b",
    })),
    ...data.owners.map((h) => ({
      key: h.id,
      at: h.from,
      title: h.how === "ai" ? t("ai") : t("owner", { name: h.name || tLead("someone") }),
      text: owner(h),
      color: "var(--primary)",
    })),
    ...data.forms.map((f) => ({ key: f.id, at: f.lead_at, title: f.form_name ? t("form", { name: f.form_name }) : t("aForm"), color: "#0866ff" })),
    ...data.clicks.map((c) => ({ key: c.id, at: c.clicked_at, title: c.referral?.headline ? t("click", { name: c.referral.headline }) : t("aClick"), color: "#0866ff" })),
    ...data.names.map((n) => ({
      key: n.id,
      at: n.changed_at,
      title: t("name", { from: n.old_name || "–", to: n.new_name }),
      text: t("nameQuote", { quote: n.quote }),
      color: "var(--primary)",
    })),
    { key: "added", at: createdAt, title: t("added"), color: "#9ca3af" },
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return (
    <>
      <ol data-testid="lead-history">
        {(all ? entries : entries.slice(0, SHORT)).map((e, i, shown) => (
          <li key={e.key} className="relative pb-3 pl-5 text-sm">
            {i < shown.length - 1 && <span aria-hidden className="absolute top-4 -bottom-1 left-[3px] w-0.5 bg-border" />}
            <span aria-hidden className="absolute top-1.5 left-0 size-2 rounded-full" style={{ backgroundColor: e.color }} />
            <p className="wrap-break-word text-foreground">{e.title}</p>
            <p className="wrap-break-word text-[13px] text-muted-foreground">
              {[new Date(e.at).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }), e.text].filter(Boolean).join(" · ")}
            </p>
          </li>
        ))}
      </ol>
      {entries.length > SHORT && !all && (
        <button type="button" onClick={() => setAll(true)} className="cursor-pointer text-[13px] font-medium text-primary hover:underline">
          {tLead("showAll", { count: entries.length })}
        </button>
      )}
    </>
  );
}
