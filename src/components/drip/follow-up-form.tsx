"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { DayCalendar } from "@/components/drip/day-calendar";
import { dayInZone } from "@/lib/days";
import { Pick } from "@/components/drip/parts";
import { BlankFields, MessagePreview, TemplatePick } from "@/components/drip/template-message";
import type { FollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Button } from "@/components/ui/button";
import { fromWallClock } from "@/lib/automations/schedule";
import type { OfficeHours } from "@/lib/drip/types";
import { emptyBlanks, findTemplate, templateProblem, type DripMessage, type FillContext } from "@/lib/drip/message";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import type { MessageTemplate } from "@/types";

/** "2026-12-30" and "11:00" on the business's clock, as a moment. */
export function momentOf(day: string, time: string, timeZone: string): Date {
  return new Date(fromWallClock(Date.parse(`${day}T${time}:00Z`), timeZone));
}

/** Every half hour of the working day, and `extra` if it is not among them. */
function timesBetween(from: string, to: string, extra: string): string[] {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const times = [];
  for (let m = minutes(from); m < minutes(to); m += 30) {
    times.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  return times.includes(extra) ? times : [...times, extra].sort();
}

/** The message, if it can still be sent. */
export function usableMessage(templates: MessageTemplate[], message: DripMessage | null | undefined): DripMessage | null {
  const template = findTemplate(templates, message);
  return message && template && !templateProblem(template) ? message : null;
}

/** A template is chosen and all its blanks are filled. */
export function messageReady(templates: MessageTemplate[], message: DripMessage | null): message is DripMessage {
  const template = findTemplate(templates, message);
  return message !== null && template !== undefined && emptyBlanks(template, message).length === 0;
}

/** Choose a template, see it as the customer will, and fill its blanks. */
export function MessageFields({
  contact,
  setup: { templates, customFields, hours },
  message,
  at,
  onChange,
}: {
  contact: FillContext["contact"];
  setup: FollowUpSetup;
  message: DripMessage | null;
  /** When it goes, for a blank with the date. */
  at: Date | null;
  onChange: (message: DripMessage | null) => void;
}) {
  const t = useTranslations("Drip.form");
  const locale = useLocale();
  const template = findTemplate(templates, message);
  return (
    <div className="space-y-2">
      <p className="text-sm">{t("message")}</p>
      <TemplatePick aria-label={t("message")} className="w-full" templates={templates} message={message} onChange={onChange} />
      {!templates.some((o) => !templateProblem(o)) && (
        <p className="text-sm text-muted-foreground">
          {t("noTemplates")}{" "}
          <Link href="/broadcasts/templates" className="text-primary hover:underline">
            {t("makeOne")}
          </Link>
        </p>
      )}
      {template && message && (
        <>
          <MessagePreview
            template={template}
            message={message}
            context={{
              contact,
              followUpDate: at?.toLocaleString(locale, { day: "numeric", month: "long", timeZone: hours.timezone }),
            }}
          />
          <BlankFields template={template} message={message} customFields={customFields} withDate onChange={onChange} />
        </>
      )}
    </div>
  );
}

/** A time within the working day. */
export function TimeField({ hours, value, onChange }: { hours: OfficeHours; value: string; onChange: (time: string) => void }) {
  const t = useTranslations("Drip.form");
  const locale = useLocale();
  const clock = (time: string) =>
    new Date(`2026-01-05T${time}:00Z`).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return (
    <label className="block space-y-2 text-sm">
      <span>{t("time")}</span>
      <Pick className="w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        {timesBetween(hours.from, hours.to, value).map((time) => (
          <option key={time} value={time}>
            {clock(time)}
          </option>
        ))}
      </Pick>
    </label>
  );
}

/**
 * Plan a message to one customer. With `quick` and a message already chosen
 * on the Drip campaigns page, picking a day on the calendar is all it takes.
 */
export function FollowUpForm({
  contact,
  setup,
  current,
  quick,
  onSaved,
  onCancel,
}: {
  contact: FillContext["contact"] & { id: string };
  setup: FollowUpSetup;
  /** What is planned now, to change it. */
  current?: { at: string; message: DripMessage };
  quick?: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Drip.form");
  const locale = useLocale();
  const { hours, templates, settings } = setup;
  const [message, setMessage] = useState<DripMessage | null>(
    () => usableMessage(templates, current?.message) ?? usableMessage(templates, settings?.message),
  );
  const [day, setDay] = useState<string | null>(() => (current ? dayInZone(new Date(current.at), hours.timezone) : null));
  const [time, setTime] = useState(() =>
    current
      ? new Date(current.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: hours.timezone })
      : hours.usual,
  );
  const [saving, setSaving] = useState(false);

  const filled = messageReady(templates, message);
  const [onlyDay] = useState(Boolean(quick && filled));
  const at = day ? momentOf(day, time, hours.timezone) : null;
  const show = (date: Date, options: Intl.DateTimeFormatOptions) =>
    date.toLocaleString(locale, { ...options, timeZone: hours.timezone });
  const ready = at !== null && filled;

  async function save(when: Date) {
    setSaving(true);
    const { error } = await createClient().rpc("schedule_follow_up", {
      p_contact_id: contact.id,
      p_send_at: when.toISOString(),
      p_message: message,
    });
    setSaving(false);
    if (error) {
      const known = { "opted out": "optedOut", "lead closed": "closed", "the time must be in the future": "past" }[error.message];
      toast.error(t(known ?? "failed"));
      return;
    }
    toast.success(t("saved", { when: show(when, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }) }));
    onSaved();
  }

  const calendar = (
    <DayCalendar
      value={day}
      timezone={hours.timezone}
      openDays={hours.send_days}
      disabled={saving}
      onPick={(picked) => {
        setDay(picked);
        if (onlyDay) void save(momentOf(picked, time, hours.timezone));
      }}
    />
  );
  const cancel = (
    <Button type="button" variant="ghost" className="max-lg:h-11 max-lg:px-4 max-lg:text-base" onClick={onCancel} disabled={saving}>
      {t("cancel")}
    </Button>
  );
  if (onlyDay) {
    return (
      <div className="w-full max-w-xs space-y-2" data-testid="follow-up-form">
        {calendar}
        <div className="flex justify-end">{cancel}</div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="follow-up-form">
      <MessageFields contact={contact} setup={setup} message={message} at={at} onChange={setMessage} />
      <div className="space-y-2">
        <p className="text-sm">{t("day")}</p>
        {calendar}
      </div>
      <TimeField hours={hours} value={time} onChange={setTime} />
      <div className="flex justify-end gap-2">
        {cancel}
        <Button type="button" className="max-lg:h-11 max-lg:px-5 max-lg:text-base" disabled={!ready || saving} onClick={() => at && void save(at)}>
          {saving && <Loader2 className="animate-spin" />}
          {at ? t("schedule", { day: show(at, { weekday: "short", day: "numeric", month: "short" }) }) : t("pickDay")}
        </Button>
      </div>
    </div>
  );
}

/** A task for oneself on a day, without any message to the customer. */
export function ReminderForm({
  contactId,
  setup: { hours },
  replaces,
  onSaved,
  onCancel,
}: {
  contactId: string;
  setup: FollowUpSetup;
  /** A message waits for its day; the reminder takes its place. */
  replaces: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Drip.form");
  const locale = useLocale();
  const { accountId, user } = useAuth();
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState(hours.usual);
  const [saving, setSaving] = useState(false);
  const at = day ? momentOf(day, time, hours.timezone) : null;

  async function save(when: Date) {
    if (when <= new Date()) return void toast.error(t("past"));
    setSaving(true);
    const db = createClient();
    const { error } = await db.from("tasks").insert({
      account_id: accountId,
      contact_id: contactId,
      title: t("task"),
      due_at: when.toISOString(),
      assigned_to: user?.id,
    });
    const undone = error || !replaces ? null : (await db.rpc("cancel_follow_up", { p_contact_id: contactId })).error;
    setSaving(false);
    if (error || undone) return void toast.error(t("remindFailed"));
    toast.success(t("remindSaved", {
      when: when.toLocaleString(locale, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: hours.timezone }),
    }));
    onSaved();
  }

  return (
    <div className="space-y-4" data-testid="reminder-form">
      <div className="space-y-2">
        <p className="text-sm">{t("day")}</p>
        <DayCalendar value={day} timezone={hours.timezone} openDays={hours.send_days} disabled={saving} onPick={setDay} />
      </div>
      <TimeField hours={hours} value={time} onChange={setTime} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="max-lg:h-11 max-lg:px-4 max-lg:text-base" onClick={onCancel} disabled={saving}>{t("cancel")}</Button>
        <Button type="button" className="max-lg:h-11 max-lg:px-5 max-lg:text-base" disabled={!at || saving} onClick={() => at && void save(at)}>
          {saving && <Loader2 className="animate-spin" />}
          {t(at ? "remind" : "pickDay")}
        </Button>
      </div>
    </div>
  );
}
