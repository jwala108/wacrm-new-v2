"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { CloseLead } from "@/components/drip/close-lead";
import { FollowUpForm, ReminderForm, usableMessage } from "@/components/drip/follow-up-form";
import { useNeedText } from "@/components/drip/needs-you";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Act, PanelLine, PanelNote, PanelRow } from "@/components/leads/panel-parts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCan } from "@/hooks/use-can";
import type { NextFollowUp } from "@/lib/drip/types";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact } from "@/types";

const TABLES = ["follow_ups", "needs_you", "drip_enrollments", "tasks"];

function useNextFollowUp(contactId: string, version?: number) {
  // Carries its contact: a slow answer must not show under the next one.
  const [state, setState] = useState<{ contactId: string; next: NextFollowUp | null } | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc("next_follow_up", { p_contact_id: contactId });
    if (!error) setState({ contactId, next: data as NextFollowUp | null });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const supabase = createClient();
    const channel = supabase.channel(`next-follow-up:${contactId}:${crypto.randomUUID()}`);
    for (const table of TABLES) {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: `contact_id=eq.${contactId}` },
        () => void load(),
      );
    }
    channel.subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [contactId, load, version]);

  return { next: state?.contactId === contactId ? state.next : null, reload: load };
}

/** Plans a message or a reminder, takes the date away again, or closes the lead. */
export function ScheduleFollowUp({
  contact,
  onClose,
  onSaved,
}: {
  contact: Contact;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const t = useTranslations("Drip.next");
  const { setup } = useFollowUpSetup();
  const tForm = useTranslations("Drip.form");
  const { next } = useNextFollowUp(contact.id);
  const [chosen, setChosen] = useState<"message" | "remind" | null>(null);
  // Templates go out on WhatsApp only, and to nobody who said STOP.
  const canWrite = Boolean(contact.phone || contact.wa_user_id) && !contact.opted_out_at;
  const planned = next?.kind === "date" ? next : undefined;
  const how = !canWrite ? "remind" : (chosen ?? (planned || (setup && usableMessage(setup.templates, setup.settings?.message)) ? "message" : "remind"));
  const saved = () => {
    onSaved?.();
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("schedule")}</DialogTitle>
        </DialogHeader>
        {setup && next && (
          <>
            <fieldset className="space-y-2">
              <legend className="sr-only">{t("how")}</legend>
              {(["message", "remind"] as const).map((kind) => (
                <label key={kind} className="flex items-center gap-2 text-sm has-disabled:text-muted-foreground">
                  <input
                    type="radio"
                    name="follow-up-how"
                    className="size-4 accent-primary"
                    checked={how === kind}
                    disabled={kind === "message" && !canWrite}
                    onChange={() => setChosen(kind)}
                  />
                  {t(kind)}
                </label>
              ))}
              {contact.opted_out_at && <p className="text-xs text-muted-foreground">{tForm("optedOut")}</p>}
            </fieldset>
            {how === "message" ? (
              <FollowUpForm contact={contact} setup={setup} current={planned} onCancel={onClose} onSaved={saved} />
            ) : (
              <ReminderForm contactId={contact.id} setup={setup} replaces={Boolean(planned)} onCancel={onClose} onSaved={saved} />
            )}
            {next.kind !== "closed" && (
              <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                {planned && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void createClient().rpc("cancel_follow_up", { p_contact_id: contact.id }).then(saved)}
                  >
                    {t("cancel")}
                  </Button>
                )}
                <CloseLead size="sm" contactId={contact.id} name={contact.name || contactHandle(contact)} stages={setup.stages} onClosed={saved} />
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What happens next with this lead, and who decided it. */
export function NextFollowUpRow({ contact, version, onChanged }: {
  contact: Contact;
  /** Load again when it changes. */
  version: number;
  onChanged: () => void;
}) {
  const t = useTranslations("Drip.next");
  const locale = useLocale();
  const canEdit = useCan("send-messages");
  const needText = useNeedText();
  const { setup } = useFollowUpSetup();
  const { next, reload } = useNextFollowUp(contact.id, version);
  const [scheduling, setScheduling] = useState(false);
  if (!setup || !next) return null;

  const when = (at: string) =>
    new Date(at).toLocaleString(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZone: setup.hours.timezone,
    });
  const view: { title?: string; note?: string; late?: boolean } = {
    date: () => {
      const date = next as Extract<NextFollowUp, { kind: "date" }>;
      return {
        title: when(date.at),
        note: `${date.words ? t("theySaid", { words: date.words }) : t("goesByItself")} ${t(date.set_by === "ai" ? "byAi" : "byTeam")}.`,
      };
    },
    drip: () => {
      const drip = next as Extract<NextFollowUp, { kind: "drip" }>;
      return {
        title: when(drip.at),
        note: drip.last ? t("dripLast", { campaign: drip.campaign }) : t("dripStep", { n: drip.step, campaign: drip.campaign }),
      };
    },
    task: () => {
      const task = next as Extract<NextFollowUp, { kind: "task" }>;
      return { title: when(task.at), note: task.title, late: task.late };
    },
    needs_you: () => ({ note: needText(next as Extract<NextFollowUp, { kind: "needs_you" }>), late: true }),
    none: () => ({}),
    closed: () => ({ note: t("closed") }),
  }[next.kind]();
  const open = canEdit && next.kind !== "closed";
  const late = view.late && "text-amber-700 dark:text-amber-400";

  return (
    <PanelRow label={t("row")} data-testid="next-follow-up">
      {view.title ? (
        <>
          <PanelLine>
            <span className={cn("min-w-0 flex-1 font-medium", late)}>{view.title}</span>
            {open && <Act onClick={() => setScheduling(true)}>{t(next.kind === "date" ? "change" : "setDate")}</Act>}
          </PanelLine>
          <PanelNote>{view.note}</PanelNote>
        </>
      ) : (
        <PanelLine className="flex-wrap gap-y-0">
          {view.note && <span className={cn("w-full text-[13px] leading-snug text-muted-foreground", open && "pt-2.5", late)}>{view.note}</span>}
          {open ? (
            <Act className="flex-1 text-left text-sm" onClick={() => setScheduling(true)}>{t("setDate")}</Act>
          ) : (
            !view.note && <span className="text-muted-foreground">{t("none")}</span>
          )}
        </PanelLine>
      )}
      {scheduling && (
        <ScheduleFollowUp
          contact={contact}
          onClose={() => setScheduling(false)}
          onSaved={() => {
            void reload();
            onChanged();
          }}
        />
      )}
    </PanelRow>
  );
}
