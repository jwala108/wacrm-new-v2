"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Choice } from "@/components/leads/choice";
import { MemberAvatar } from "@/components/leads/member-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { canTakeLeads, memberName, useMembers } from "@/hooks/use-members";
import { usePresence } from "@/hooks/use-presence";
import { personRule, type LeadRules } from "@/lib/leads/sharing";
import { leadChanged, loadLeadRules, transferErrorKey } from "@/lib/leads/transfer";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const QUICK = ["service", "language", "leave", "asked"] as const;

/** Gives one lead, or several picked ones, to someone else, with a reason. */
export function TransferDialog({
  contactIds,
  name,
  currentId,
  openTasks = 0,
  onClose,
  onDone,
}: {
  contactIds: string[];
  /** Whose lead it is; not needed for several. */
  name?: string;
  /** Has the lead now, so is not offered. */
  currentId?: string | null;
  openTasks?: number;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useTranslations("Team.transfer");
  const { accountId } = useAuth();
  const { getPresence } = usePresence();
  const members = useMembers();
  const [rules, setRules] = useState<LeadRules | null>(null);
  const [loads, setLoads] = useState<Record<string, number>>({});
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    const supabase = createClient();
    loadLeadRules(supabase, accountId)
      .then((r) => !cancelled && setRules(r.rules))
      .catch((err) => console.error("[TransferDialog] rules error:", err));
    // How busy everyone is; only admins get the numbers.
    void supabase.rpc("team_overview").then(({ data }) => {
      const rows = (data as { members?: { user_id: string; leads: number | null }[] } | null)?.members;
      if (cancelled || !rows) return;
      setLoads(Object.fromEntries(rows.flatMap((m) => (m.leads === null ? [] : [[m.user_id, m.leads]]))));
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const people = members
    .filter((m) => canTakeLeads(m) && m.user_id !== currentId)
    .map((m) => {
      const rule = rules && personRule(rules, m.user_id, m.account_role);
      const load = loads[m.user_id];
      const full = !!rule?.lim && load !== undefined && load >= rule.lim;
      const away = rule?.st === "leave";
      return {
        id: m.user_id,
        name: memberName(m),
        away,
        bad: away || full,
        text: away ? t("onLeave") : load === undefined ? undefined : t(full ? "loadFull" : "load", { count: load }),
      };
    });
  const chosen = people.find((p) => p.id === to && !p.away);
  const needWhy = rules?.needWhy ?? true;

  async function submit() {
    if (!chosen) return;
    const why = reason.trim();
    if (needWhy && !why) {
      setMissing(true);
      return;
    }
    setBusy(true);
    const { data, error } = await createClient().rpc("transfer_leads", {
      p_contact_ids: contactIds,
      p_to: chosen.id,
      p_reason: why,
    });
    setBusy(false);
    if (error) {
      const key = transferErrorKey(error);
      if (key === "failed") console.error("[TransferDialog] error:", error);
      toast.error(t(`errors.${key}`));
      return;
    }
    const { waiting } = data as { moved: number; waiting: number };
    toast.success(
      waiting > 0
        ? t(rules?.pass === "admin" ? "sentToAdmin" : "askedToAccept", { name: chosen.name })
        : t("done", { name: chosen.name }),
    );
    leadChanged();
    onDone?.();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {contactIds.length > 1 ? t("titleMany", { count: contactIds.length }) : t("title", { name: name ?? "" })}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">{t("to")}</h3>
          <div role="radiogroup" aria-label={t("to")} className="space-y-2">
            {people.map((p) => (
              <Choice
                key={p.id}
                on={chosen?.id === p.id}
                disabled={p.away}
                onPick={() => setTo(p.id)}
                title={p.name}
                text={p.text}
                textTone={p.bad ? "bad" : undefined}
                icon={<MemberAvatar name={p.name} presence={getPresence(p.id)} />}
              />
            ))}
            {members.length > 0 && people.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("nobody")}</p>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="transfer-reason" className="block text-sm font-semibold text-foreground">
            {t("reason")}
          </label>
          <Textarea
            id="transfer-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => {
              setReason(e.target.value);
              setMissing(false);
            }}
            placeholder={t("reasonPlaceholder")}
            aria-invalid={missing}
            className={cn("min-h-18", missing && "border-destructive")}
          />
          {missing && (
            <p role="alert" className="text-sm text-destructive">
              {t("errors.noReason")}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setReason(t(`quick.${key}`));
                  setMissing(false);
                }}
                className="min-h-9 rounded-full border border-border px-3 text-xs font-medium text-muted-foreground hover:border-primary/50 hover:text-foreground"
              >
                {t(`quick.${key}`)}
              </button>
            ))}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {openTasks > 0 ? t("movesTasks", { count: openTasks }) : t("moves")}
        </p>
        <Button onClick={() => void submit()} disabled={busy || !chosen} className="h-11 w-full">
          {busy && <Loader2 className="size-4 animate-spin" />}
          {t("submit")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
