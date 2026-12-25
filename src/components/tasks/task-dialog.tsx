"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { MemberSelect } from "@/components/contacts/member-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import type { Member } from "@/hooks/use-members";
import { nextFullHour, toLocalInput } from "@/lib/local-datetime";
import { LeadPick } from "@/components/tasks/lead-pick";
import { createClient } from "@/lib/supabase/client";
import type { Task } from "@/lib/tasks/tasks";

interface TaskDialogProps {
  /** Left out: the person picks the lead first. */
  contactId?: string;
  /** Set to change a task; leave out to make one. */
  task?: Task;
  members: Member[];
  onClose: () => void;
  onSaved: () => void;
}

/** Mount it to open it, so each opening starts from fresh values. */
export function TaskDialog({ contactId, task, members, onClose, onSaved }: TaskDialogProps) {
  const t = useTranslations("Tasks");
  const { accountId, user } = useAuth();
  const [title, setTitle] = useState(task?.title ?? "");
  const [due, setDue] = useState(() =>
    toLocalInput(task ? new Date(task.due_at) : nextFullHour()),
  );
  const [assignee, setAssignee] = useState<string | null>(
    task ? task.assigned_to : (user?.id ?? null),
  );
  const [lead, setLead] = useState<Parameters<typeof LeadPick>[0]["lead"]>(null);
  const [saving, setSaving] = useState(false);
  const forId = contactId ?? task?.contact_id ?? lead?.id;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId || !title.trim() || !due || !forId) return;
    setSaving(true);
    const values = {
      title: title.trim(),
      due_at: new Date(due).toISOString(),
      assigned_to: assignee,
    };
    const supabase = createClient();
    const { error } = task
      ? await supabase.from("tasks").update(values).eq("id", task.id)
      : await supabase
          .from("tasks")
          .insert({ ...values, account_id: accountId, contact_id: forId });
    setSaving(false);
    if (error) {
      toast.error(t("saveFailed"));
      return;
    }
    toast.success(t("saved"));
    onSaved();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t(task ? "editTitle" : "newTitle")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          {!contactId && !task && (
            <div className="space-y-1.5">
              <Label htmlFor="task-lead">{t("lead.label")}</Label>
              <LeadPick id="task-lead" lead={lead} onPick={setLead} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="task-title">{t("what")}</Label>
            <Input
              id="task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("whatPlaceholder")}
              maxLength={300}
              required
              autoFocus={Boolean(forId)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-due">{t("when")}</Label>
            <Input
              id="task-due"
              type="datetime-local"
              value={due}
              onChange={(e) => setDue(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-who">{t("who")}</Label>
            <MemberSelect
              id="task-who"
              members={members}
              value={assignee}
              onChange={setAssignee}
              emptyLabel={t("nobody")}
            />
          </div>
          <DialogFooter className="border-border bg-popover">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={saving || !title.trim() || !due || !forId}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
