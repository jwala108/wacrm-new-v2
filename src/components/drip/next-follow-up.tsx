"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { CloseLead } from "@/components/drip/close-lead";
import { FollowUpForm } from "@/components/drip/follow-up-form";
import { useNeedText } from "@/components/drip/needs-you";
import { Pill } from "@/components/drip/parts";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";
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
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact } from "@/types";

const TABLES = ["follow_ups", "needs_you", "drip_enrollments", "tasks"];

function useNextFollowUp(contactId: string) {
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
  }, [contactId, load]);

  return { next: state?.contactId === contactId ? state.next : null, reload: load };
}

/** The form in a window, for the chat. */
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
  const { next } = useNextFollowUp(contact.id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("schedule")}</DialogTitle>
        </DialogHeader>
        {setup && next && (
          <FollowUpForm
            contact={contact}
            setup={setup}
            current={next.kind === "date" ? next : undefined}
            onCancel={onClose}
            onSaved={() => {
              onSaved?.();
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What happens next with this lead, and who decided it. */
export function NextFollowUpBox({ contact }: { contact: Contact }) {
  const t = useTranslations("Drip.next");
  const locale = useLocale();
  const canEdit = useCan("send-messages");
  const needText = useNeedText();
  const { setup } = useFollowUpSetup();
  const { next, reload } = useNextFollowUp(contact.id);
  const [scheduling, setScheduling] = useState(false);
  if (!setup || !next) return null;

  const when = (at: string) =>
    new Date(at).toLocaleString(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "numeric",
      minute: "2-digit",
      timeZone: setup.hours.timezone,
    });
  const view = {
    date: () => {
      const date = next as Extract<NextFollowUp, { kind: "date" }>;
      return {
        pill: date.set_by === "ai" ? <Pill tone="good">{t("byAi")}</Pill> : <Pill>{t("byTeam")}</Pill>,
        title: when(date.at),
        note: date.words ? t("theySaid", { words: date.words }) : t("goesByItself"),
      };
    },
    drip: () => {
      const drip = next as Extract<NextFollowUp, { kind: "drip" }>;
      return {
        pill: <Pill>{t("byDrip")}</Pill>,
        title: when(drip.at),
        note: drip.last ? t("dripLast", { campaign: drip.campaign }) : t("dripStep", { n: drip.step, campaign: drip.campaign }),
      };
    },
    task: () => {
      const task = next as Extract<NextFollowUp, { kind: "task" }>;
      return {
        pill: task.late ? <Pill tone="todo">{t("late")}</Pill> : <Pill>{t("byTeam")}</Pill>,
        title: when(task.at),
        note: task.title,
      };
    },
    needs_you: () => ({
      pill: <Pill tone="todo">{t("needsYou")}</Pill>,
      title: null,
      note: needText(next as Extract<NextFollowUp, { kind: "needs_you" }>),
    }),
    none: () => ({ pill: null, title: null, note: t("none") }),
    closed: () => ({ pill: null, title: null, note: t("closed") }),
  }[next.kind]();

  return (
    <section aria-label={t("title")} className="space-y-2.5 rounded-xl border border-border bg-background p-3" data-testid="next-follow-up">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{t("title")}</h3>
        {view.pill}
      </div>
      <div className="text-sm">
        {view.title && <p className="font-semibold text-foreground">{view.title}</p>}
        <p className="break-words text-muted-foreground">{view.note}</p>
      </div>
      {canEdit && next.kind !== "closed" && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setScheduling(true)}>
            {t(next.kind === "date" ? "change" : "setDate")}
          </Button>
          {next.kind === "date" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void createClient().rpc("cancel_follow_up", { p_contact_id: contact.id }).then(reload)}
            >
              {t("cancel")}
            </Button>
          )}
          <CloseLead
            size="sm"
            contactId={contact.id}
            name={contact.name || contactHandle(contact)}
            stages={setup.stages}
            onClosed={reload}
          />
        </div>
      )}
      {scheduling && <ScheduleFollowUp contact={contact} onClose={() => setScheduling(false)} onSaved={reload} />}
    </section>
  );
}
