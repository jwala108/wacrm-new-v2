"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, Bot, Hand, Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { MemberAvatar } from "@/components/leads/member-avatar";
import { TransferDialog } from "@/components/leads/transfer-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { memberName, useMembers } from "@/hooks/use-members";
import { usePresence } from "@/hooks/use-presence";
import {
  leadChanged,
  onLeadChanged,
  spanParts,
  transferErrorKey,
  type LeadHandler,
  type WaitingTransfer,
} from "@/lib/leads/transfer";
import { createClient } from "@/lib/supabase/client";

/** Lines of the history shown before "Show all". */
const SHORT = 4;

interface Loaded {
  contactId: string;
  name: string;
  history: LeadHandler[];
  waiting: WaitingTransfer | null;
  canPass: boolean;
}

/** Who handles a lead now, passing it on, and everyone who had it before. */
export function LeadOwner({
  contactId,
  openTasks,
  onChanged,
}: {
  contactId: string;
  openTasks: number;
  onChanged?: () => void;
}) {
  const t = useTranslations("Team.lead");
  const tTransfer = useTranslations("Team.transfer");
  const { user, canManageMembers } = useAuth();
  const canEdit = useCan("send-messages");
  const canTransfer = useCan("transfer");
  const members = useMembers();
  const { getPresence } = usePresence();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [passing, setPassing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [contact, history, waiting, canPass] = await Promise.all([
      supabase.from("contacts").select("name, phone").eq("id", contactId).maybeSingle(),
      supabase.rpc("lead_history", { p_contact_id: contactId }),
      supabase
        .from("lead_transfers")
        .select("id, asked_by, to_user, reason, needs")
        .eq("contact_id", contactId)
        .eq("status", "waiting")
        .maybeSingle(),
      supabase.rpc("can_pass_lead", { p_contact_id: contactId }),
    ]);
    // Gone from view: it was just passed on, and this person sees only their own.
    if (!contact.data || history.error) return;
    setLoaded({
      contactId,
      name: contact.data.name || contact.data.phone || "",
      history: (history.data ?? []) as LeadHandler[],
      waiting: (waiting.data as WaitingTransfer | null) ?? null,
      canPass: canPass.data === true,
    });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const refresh = () => void load();
    const off = onLeadChanged(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      off();
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  const lead = loaded?.contactId === contactId ? loaded : null;
  if (!lead) return null;

  const now = lead.history.find((h) => h.to === null && h.how !== "ai");
  const nowName = now?.name || "";
  const mine = !!now && now.userId === user?.id;
  const nameOf = (id: string | null) => memberName(members.find((m) => m.user_id === id));
  const waiting = lead.waiting;
  const mayApprove =
    !!waiting && ((canManageMembers && canTransfer) || (waiting.needs === "accept" && waiting.to_user === user?.id));

  async function run(call: () => PromiseLike<{ error: { code: string; message: string } | null }>, done: string) {
    setBusy(true);
    const { error } = await call();
    setBusy(false);
    if (error) {
      const key = transferErrorKey(error);
      if (key === "failed") console.error("[LeadOwner] error:", error);
      toast.error(tTransfer(`errors.${key}`));
    } else {
      toast.success(done);
    }
    leadChanged();
    onChanged?.();
  }
  const decide = (yes: boolean, done: string) =>
    run(() => createClient().rpc("decide_transfer", { p_transfer_id: waiting!.id, p_yes: yes }), done);

  return (
    <div className="space-y-4" data-testid="lead-owner">
      <section className="space-y-3 rounded-xl border border-border p-3">
        <div className="flex items-center gap-3">
          <MemberAvatar
            name={nowName}
            presence={now?.userId ? getPresence(now.userId) : undefined}
          />
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{t("handledBy")}</p>
            <p className="truncate text-sm font-semibold text-foreground">{nowName || t("nobody")}</p>
          </div>
        </div>

        {waiting ? (
          <>
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-foreground">
              {t(waiting.needs === "admin" ? "waitsAdmin" : "waitsPerson", { name: nameOf(waiting.to_user) })}
              {waiting.reason && <span className="block text-xs text-muted-foreground">{waiting.reason}</span>}
            </p>
            {mayApprove && (
              <Button
                className="w-full"
                disabled={busy}
                onClick={() => void decide(true, tTransfer("done", { name: nameOf(waiting.to_user) }))}
              >
                {t(waiting.needs === "admin" ? "approve" : "accept")}
              </Button>
            )}
            {(mayApprove || waiting.asked_by === user?.id) && (
              <Button
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => void decide(false, t(waiting.asked_by === user?.id ? "cancelled" : "declined"))}
              >
                {t(waiting.asked_by === user?.id ? "cancel" : "decline")}
              </Button>
            )}
          </>
        ) : lead.canPass ? (
          <Button className="w-full" onClick={() => setPassing(true)}>
            <ArrowLeftRight className="size-4" />
            {t(now ? "transfer" : "give")}
          </Button>
        ) : now ? (
          <p className="text-xs text-muted-foreground">
            {mine ? t("askAdmin") : t("notYours", { name: nowName })}
          </p>
        ) : null}
        {!now && !waiting && canEdit && user && (
          <Button
            variant={lead.canPass ? "outline" : "default"}
            className="w-full"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  createClient().rpc("transfer_leads", { p_contact_ids: [contactId], p_to: user.id, p_reason: "" }),
                t("taken"),
              )
            }
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Hand className="size-4" />}
            {t("take")}
          </Button>
        )}
      </section>

      {lead.history.length > 0 && (
        <section>
          <h3 className="mb-3 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {t("history")}
          </h3>
          <ol>
            {(showAll ? lead.history : lead.history.slice(0, SHORT)).map((h, i, shown) => (
              <HistoryLine key={h.id} handler={h} last={i === shown.length - 1} />
            ))}
          </ol>
          {lead.history.length > SHORT && !showAll && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="mt-1 px-1 text-xs font-medium text-primary hover:underline"
            >
              {t("showAll", { count: lead.history.length })}
            </button>
          )}
        </section>
      )}

      {passing && (
        <TransferDialog
          contactIds={[contactId]}
          name={lead.name}
          currentId={now?.userId}
          openTasks={openTasks}
          onClose={() => setPassing(false)}
          onDone={onChanged}
        />
      )}
    </div>
  );
}

function HistoryLine({ handler: h, last }: { handler: LeadHandler; last: boolean }) {
  const t = useTranslations("Team.lead");
  const locale = useLocale();
  const at = (iso: string) =>
    new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const ai = h.how === "ai";
  const name = ai ? t("ai") : h.name || t("someone");
  const span = h.to ? spanParts(h.from, h.to) : null;
  const work = [
    h.messages > 0 && t("messages", { count: h.messages }),
    h.calls > 0 && t("calls", { count: h.calls }),
  ].filter(Boolean);
  const how =
    ai || h.how === "existing"
      ? null
      : h.how === "late"
        ? t("how.late", { minutes: Number(h.reason) || 0 })
        : t(`how.${h.how}`, { name: h.by || t("someone") });
  const why = h.how === "late" ? null : h.reason;

  return (
    <li className="relative pb-4 pl-11">
      {!last && <span className="absolute top-8 bottom-0 left-[15px] w-0.5 bg-border" aria-hidden />}
      <span className="absolute top-0 left-0">
        {ai ? (
          <span className="grid size-8 place-items-center rounded-full bg-primary/15 text-primary" aria-hidden>
            <Bot className="size-4" />
          </span>
        ) : (
          <MemberAvatar name={name} className="size-8" />
        )}
      </span>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <strong className="min-w-0 truncate font-semibold text-foreground">{name}</strong>
        <span
          className={
            span
              ? "shrink-0 text-xs font-semibold text-muted-foreground"
              : "shrink-0 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
          }
        >
          {!span
            ? t("now")
            : span.days > 0
              ? t("spanDays", span)
              : span.hours > 0
                ? t("spanHours", span)
                : t("spanMinutes", span)}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {h.how === "existing"
          ? h.to
            ? t("until", { to: at(h.to) })
            : t("beforeHistory")
          : h.to
            ? t("fromTo", { from: at(h.from), to: at(h.to) })
            : t("since", { from: at(h.from) })}
      </p>
      <p className="text-xs text-muted-foreground">{work.length > 0 ? work.join(", ") : t("noReply")}</p>
      {(how || why) && (
        <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
          {how}
          {why && <span className="block text-sm text-foreground">{why}</span>}
        </p>
      )}
    </li>
  );
}
