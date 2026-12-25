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
import { useAuth } from "@/hooks/use-auth";
import { stageFor } from "@/lib/contacts/closed-reason";
import { putLeadStage } from "@/lib/capi/client";
import { dayInZone } from "@/lib/days";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DripMessage } from "@/lib/drip/message";
import { dialLink } from "@/lib/inbox/row-status";
import { createClient } from "@/lib/supabase/client";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact } from "@/types";

/**
 * What came of a call, in one tap; after a talk also when to follow up.
 * A sheet from below on phones.
 */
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
  const tStages = useTranslations("LeadStages");
  const { accountId, user } = useAuth();
  const [talked, setTalked] = useState(false);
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
      p_talked: true,
      p_note: t("noteTalked"),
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

  function finish(text: string, undo: () => Promise<unknown>) {
    toast.success(text, { duration: 8000, action: { label: t("undo"), onClick: () => void undo().then(onSaved) } });
    onSaved();
    onClose();
  }

  /** Notes the call; what comes back takes all of it off again. */
  async function record(talked: boolean, text: string, done: string[] = []) {
    const db = createClient();
    const { data: chat } = await db.from("conversations").select("id, last_call_at, last_reply_at").eq("contact_id", contact.id).maybeSingle();
    const { error } = await db.rpc("save_call", {
      p_contact_id: contact.id, p_talked: talked, p_note: text, p_task: null, p_due_at: null, p_done: done, p_message: null,
    });
    if (error) throw error;
    return async () => {
      const newest = (table: "contact_notes" | "contact_calls") =>
        db.from(table).select("id").eq("contact_id", contact.id).eq("user_id", user?.id ?? "").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const [note, call] = await Promise.all([newest("contact_notes"), newest("contact_calls")]);
      await Promise.all([
        note.data && db.from("contact_notes").delete().eq("id", note.data.id).eq("note_text", text),
        call.data && db.from("contact_calls").delete().eq("id", call.data.id),
        done.length > 0 && db.from("tasks").update({ completed_at: null }).in("id", done),
        talked && chat && db.from("conversations").update({ last_call_at: chat.last_call_at, last_reply_at: chat.last_reply_at }).eq("id", chat.id),
      ]);
    };
  }

  /** Call again on the next day. What is planned for this lead stays. */
  async function noAnswer() {
    if (!setup) return;
    setSaving(true);
    const db = createClient();
    const tomorrow = new Date(Date.parse(dayInZone(new Date(), setup.hours.timezone)) + 86_400_000).toISOString().slice(0, 10);
    const at = momentOf(tomorrow, setup.hours.usual, setup.hours.timezone);
    // Only the reminders for this very call are done now.
    const done = due.filter((task) => task.title === t("task")).map((task) => task.id);
    try {
      const { data, error } = await db
        .from("tasks")
        .insert({ account_id: accountId, contact_id: contact.id, title: t("task"), due_at: at.toISOString(), assigned_to: user?.id })
        .select("id")
        .single();
      if (error) throw error;
      const off = await record(false, t("noteNoAnswer"), done);
      finish(
        t("againOn", { when: at.toLocaleString(locale, { weekday: "long", hour: "numeric", minute: "2-digit", timeZone: setup.hours.timezone }) }),
        () => Promise.all([off(), db.from("tasks").delete().eq("id", data.id)]),
      );
    } catch {
      setSaving(false);
      toast.error(t("failed"));
    }
  }

  /** The number or the person is no use: the lead goes to the fitting closed stage. */
  async function close(reason: "wrong_number" | "not_interested") {
    const stage = setup && stageFor(reason, setup.stages);
    if (!stage) return;
    setSaving(true);
    const db = createClient();
    try {
      const { data: before } = await db.from("contacts").select("lead_stage_id, closed_reason").eq("id", contact.id).single();
      const { data: next } = await db.rpc("next_follow_up", { p_contact_id: contact.id });
      if (before?.lead_stage_id !== stage.id) {
        const result = await putLeadStage(
          contact.id,
          { stage_id: stage.id },
          { confirmText: (event) => tStages("confirmSend", { event }), failMessage: tStages("changeFailed") },
        );
        if (result === "cancelled") return setSaving(false);
      }
      await db.from("contacts").update({ closed_reason: reason }).eq("id", contact.id);
      const off = await record(reason === "not_interested", t(reason === "wrong_number" ? "noteWrong" : "noteNotInterested"));
      finish(t("closedNow", { stage: stage.name }), async () => {
        // Straight to the table: going back must not tell Meta anything.
        await db.from("contacts").update({ lead_stage_id: before?.lead_stage_id, closed_reason: before?.closed_reason ?? null }).eq("id", contact.id);
        await off();
        // Closing the lead took the planned message off.
        if (next?.kind === "date") await db.rpc("schedule_follow_up", { p_contact_id: contact.id, p_send_at: next.at, p_message: next.message });
      });
    } catch (error) {
      setSaving(false);
      toast.error(error instanceof Error ? error.message : t("failed"));
    }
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

        {!talked ? (
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" className="h-10" disabled={saving} onClick={() => setTalked(true)}>{t("talked")}</Button>
            <Button type="button" variant="outline" className="h-10" disabled={saving || !setup} onClick={() => void noAnswer()}>{t("noAnswer")}</Button>
            {(["wrong_number", "not_interested"] as const).map((reason) => (
              <Button
                key={reason}
                type="button"
                variant="outline"
                className="h-10"
                disabled={saving || !setup || !stageFor(reason, setup.stages)}
                onClick={() => void close(reason)}
              >
                {tStages(`reasons.${reason}`)}
              </Button>
            ))}
            {failed && <p className="col-span-2 text-sm text-destructive">{t("loadFailed")}</p>}
          </div>
        ) : (
          <>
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
          {setup ? (
            <CloseLead contactId={contact.id} name={name} stages={setup.stages} onClosed={() => void save(null)} />
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={() => void save(null)}>
              {t("nothing")}
            </Button>
            <Button type="button" disabled={!ready || saving} onClick={() => void save(at)}>
              {saving && <Loader2 className="animate-spin" />}
              {t("save")}
            </Button>
          </span>
        </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
