"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { CloseLead } from "@/components/drip/close-lead";
import { DayCalendar } from "@/components/drip/day-calendar";
import { MessageFields, messageReady, momentOf, TimeField, usableMessage } from "@/components/drip/follow-up-form";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DripMessage } from "@/lib/drip/message";
import { dialLink } from "@/lib/inbox/row-status";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact } from "@/types";

/** What came of a call and when to follow up. A sheet from below on phones. */
export function AfterCallDialog({
  contact,
  onClose,
  onSaved,
}: {
  contact: Contact;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("Inbox.call");
  const tForm = useTranslations("Drip.form");
  const locale = useLocale();
  const { setup, failed } = useFollowUpSetup();
  const [talked, setTalked] = useState<boolean | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [due, setDue] = useState<{ id: string; title: string }[]>([]);
  const [keep, setKeep] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [remind, setRemind] = useState(true);
  // null until the person decides: a message that already waits stays planned.
  const [wantsMessage, setWantsMessage] = useState<boolean | null>(null);
  // undefined while it loads.
  const [planned, setPlanned] = useState<DripMessage | null | undefined>(undefined);
  const [picked, setPicked] = useState<DripMessage | null | undefined>(undefined);
  const [time, setTime] = useState<string | null>(null);

  const name = contact.name || contactHandle(contact);
  const optedOut = Boolean(contact.opted_out_at);
  const sends = !optedOut && (wantsMessage ?? Boolean(planned));
  const message =
    picked !== undefined || !setup
      ? (picked ?? null)
      : (usableMessage(setup.templates, planned) ?? usableMessage(setup.templates, setup.settings?.message));
  const at = setup && day ? momentOf(day, time ?? setup.hours.usual, setup.hours.timezone) : null;
  const ready =
    setup !== null &&
    planned !== undefined &&
    talked !== null &&
    at !== null &&
    (remind || sends) &&
    (!sends || messageReady(setup.templates, message));
  const number = dialLink(contact.phone)?.slice("tel:".length) ?? "";

  useEffect(() => {
    let cancelled = false;
    void createClient()
      .from("tasks")
      .select("id, title")
      .eq("contact_id", contact.id)
      .is("completed_at", null)
      .lte("due_at", new Date().toISOString())
      .order("due_at")
      .then(({ data }) => {
        if (!cancelled && data) setDue(data);
      });
    void createClient()
      .from("follow_ups")
      .select("message")
      .eq("contact_id", contact.id)
      .eq("status", "waiting")
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setPlanned((data?.message as DripMessage | undefined) ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [contact.id]);

  async function save(at: Date | null) {
    setSaving(true);
    const { error } = await createClient().rpc("save_call", {
      p_contact_id: contact.id,
      p_talked: talked,
      p_note: t(talked ? "noteTalked" : "noteNoAnswer"),
      p_task: remind ? t("task") : null,
      p_due_at: at?.toISOString() ?? null,
      p_done: due.map((task) => task.id).filter((id) => !keep.includes(id)),
      p_message: at && sends ? message : null,
    });
    setSaving(false);
    if (error) {
      const known = { "opted out": "optedOut", "lead closed": "closed", "the time must be in the future": "past" }[error.message];
      toast.error(known ? tForm(known) : t("failed"));
      return;
    }
    if (at && setup) {
      toast.success(
        t("saved", {
          day: at.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", timeZone: setup.hours.timezone }),
        }),
      );
    }
    onSaved();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover text-popover-foreground max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-6">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-2">
            <span className="break-words">{name}</span>
            <a href={`tel:${number}`} className="text-foreground hover:underline">
              {number}
            </a>
            <button
              type="button"
              aria-label={t("copy")}
              title={t("copy")}
              onClick={() =>
                void navigator.clipboard.writeText(number).then(
                  () => toast.success(t("copied")),
                  () => toast.error(t("copyFailed")),
                )
              }
              className="rounded p-1 hover:text-foreground"
            >
              <Copy className="size-3.5" />
            </button>
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          {[true, false].map((answer) => (
            <Button
              key={String(answer)}
              type="button"
              variant="outline"
              aria-pressed={talked === answer}
              onClick={() => setTalked(answer)}
              className={cn("h-10", talked === answer && "border-primary bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary dark:border-primary dark:bg-primary/15 dark:hover:bg-primary/15")}
            >
              {t(answer ? "talked" : "noAnswer")}
            </Button>
          ))}
        </div>

        {due.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm">{t("done")}</legend>
            {due.map((task) => (
              <label key={task.id} className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={!keep.includes(task.id)}
                  onCheckedChange={(checked) =>
                    setKeep((prev) => (checked ? prev.filter((id) => id !== task.id) : [...prev, task.id]))
                  }
                />
                <span className="min-w-0 break-words">{task.title}</span>
              </label>
            ))}
          </fieldset>
        )}

        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm">{t("next")}</legend>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={remind} onCheckedChange={setRemind} />
            {t("remind")}
          </label>
          <label className="flex items-center gap-2 text-sm has-disabled:text-muted-foreground">
            <Checkbox checked={sends} disabled={optedOut} onCheckedChange={setWantsMessage} />
            {t("sendMessage")}
          </label>
          {optedOut && <p className="text-xs text-muted-foreground">{tForm("optedOut")}</p>}
        </fieldset>

        {setup ? (
          <>
            {sends && <MessageFields contact={contact} setup={setup} message={message} at={at} onChange={setPicked} />}
            <div className="space-y-2">
              <p className="text-sm">{tForm("day")}</p>
              <DayCalendar
                value={day}
                onPick={setDay}
                timezone={setup.hours.timezone}
                openDays={setup.hours.send_days}
                disabled={saving}
              />
            </div>
            <TimeField hours={setup.hours} value={time ?? setup.hours.usual} onChange={setTime} />
          </>
        ) : failed ? (
          <p className="text-sm text-destructive">{t("loadFailed")}</p>
        ) : (
          <Loader2 className="size-5 animate-spin text-primary" />
        )}

        <div className="flex justify-between gap-2">
          {setup && talked !== null ? (
            <CloseLead contactId={contact.id} name={name} stages={setup.stages} onClosed={() => void save(null)} />
          ) : (
            <span />
          )}
          <Button
            type="button"
            disabled={!ready || saving}
            onClick={() => void save(at)}
          >
            {saving && <Loader2 className="animate-spin" />}
            {t("save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
