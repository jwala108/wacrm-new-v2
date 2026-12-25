"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { MemberAvatar } from "@/components/leads/member-avatar";
import { Act, PanelLine, PanelNote, PanelRow } from "@/components/leads/panel-parts";
import { TransferDialog } from "@/components/leads/transfer-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { memberName, useMembers } from "@/hooks/use-members";
import { usePresence } from "@/hooks/use-presence";
import {
  leadChanged,
  onLeadChanged,
  transferErrorKey,
  type LeadHandler,
  type WaitingTransfer,
} from "@/lib/leads/transfer";
import { createClient } from "@/lib/supabase/client";

interface Loaded {
  contactId: string;
  name: string;
  history: LeadHandler[];
  waiting: WaitingTransfer | null;
  canPass: boolean;
}

/** Who handles a lead now, and passing it on. */
export function LeadOwner({
  contactId,
  openTasks,
  version,
  onChanged,
}: {
  contactId: string;
  openTasks: number;
  /** Load again when it changes. */
  version: number;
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
  }, [load, version]);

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
    <PanelRow label={t("owner")} data-testid="lead-owner">
      <PanelLine>
        {now && <MemberAvatar name={nowName} presence={now.userId ? getPresence(now.userId) : undefined} className="size-7" />}
        <span className={now ? "min-w-0 flex-1 truncate font-medium" : "min-w-0 flex-1 text-muted-foreground"}>{nowName || t("nobody")}</span>
        {!now && !waiting && canEdit && user && (
          <Act
            disabled={busy}
            title={t("take")}
            onClick={() =>
              void run(
                () => createClient().rpc("transfer_leads", { p_contact_ids: [contactId], p_to: user.id, p_reason: "" }),
                t("taken"),
              )
            }
          >
            {t("takeShort")}
          </Act>
        )}
        {!waiting && lead.canPass && (
          <Act title={t(now ? "transfer" : "give")} onClick={() => setPassing(true)}>{t(now ? "transferShort" : "giveShort")}</Act>
        )}
      </PanelLine>
      {waiting ? (
        <div className="mb-2 space-y-2 rounded-lg bg-amber-500/10 px-3 py-2.5 text-sm">
          <p>
            {t(waiting.needs === "admin" ? "waitsAdmin" : "waitsPerson", { name: nameOf(waiting.to_user) })}
            {waiting.reason && <span className="block text-xs text-muted-foreground">{waiting.reason}</span>}
          </p>
          <div className="flex flex-wrap gap-2 empty:hidden">
            {mayApprove && (
              <Button size="sm" disabled={busy} onClick={() => void decide(true, tTransfer("done", { name: nameOf(waiting.to_user) }))}>
                {t(waiting.needs === "admin" ? "approve" : "accept")}
              </Button>
            )}
            {(mayApprove || waiting.asked_by === user?.id) && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void decide(false, t(waiting.asked_by === user?.id ? "cancelled" : "declined"))}
              >
                {t(waiting.asked_by === user?.id ? "cancel" : "decline")}
              </Button>
            )}
          </div>
        </div>
      ) : now && !lead.canPass ? (
        <PanelNote>{mine ? t("askAdmin") : t("notYours", { name: nowName })}</PanelNote>
      ) : null}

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
    </PanelRow>
  );
}
