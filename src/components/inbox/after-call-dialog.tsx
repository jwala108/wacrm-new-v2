"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { CloseLead } from "@/components/drip/close-lead";
import { DayCalendar } from "@/components/drip/day-calendar";
import { momentOf } from "@/components/drip/follow-up-form";
import { useFollowUpSetup } from "@/components/drip/use-follow-up-setup";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  const locale = useLocale();
  const { setup, failed } = useFollowUpSetup();
  const [talked, setTalked] = useState<boolean | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [due, setDue] = useState<{ id: string; title: string }[]>([]);
  const [keep, setKeep] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const name = contact.name || contactHandle(contact);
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
      p_task: t("task"),
      p_due_at: at?.toISOString() ?? null,
      p_done: due.map((task) => task.id).filter((id) => !keep.includes(id)),
    });
    setSaving(false);
    if (error) {
      toast.error(t("failed"));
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

        <div className="space-y-2">
          <p className="text-sm">{t("next")}</p>
          {setup ? (
            <DayCalendar
              value={day}
              onPick={setDay}
              timezone={setup.hours.timezone}
              openDays={setup.hours.send_days}
              disabled={saving}
            />
          ) : failed ? (
            <p className="text-sm text-destructive">{t("loadFailed")}</p>
          ) : (
            <Loader2 className="size-5 animate-spin text-primary" />
          )}
        </div>

        <div className="flex justify-between gap-2">
          {setup && talked !== null ? (
            <CloseLead contactId={contact.id} name={name} stages={setup.stages} onClosed={() => void save(null)} />
          ) : (
            <span />
          )}
          <Button
            type="button"
            disabled={!setup || talked === null || !day || saving}
            onClick={() => setup && day && void save(momentOf(day, setup.hours.usual, setup.hours.timezone))}
          >
            {saving && <Loader2 className="animate-spin" />}
            {t("save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
