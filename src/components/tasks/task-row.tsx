"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { MessageCircleReply, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Checkbox } from "@/components/ui/checkbox";
import { memberName, type Member } from "@/hooks/use-members";
import { createClient } from "@/lib/supabase/client";
import { DUE_CLASS, formatDue, taskGroup, type Task } from "@/lib/tasks/tasks";
import { cn } from "@/lib/utils";
import { TaskDialog } from "./task-dialog";

interface TaskRowProps {
  task: Task;
  members: Member[];
  canEdit: boolean;
  onChanged: () => void;
  /** Shows whose task it is, for lists over many contacts. */
  onOpenContact?: (contactId: string) => void;
  /** Without a box, for the lead panel. */
  plain?: boolean;
}

export function TaskRow({ task, members, canEdit, onChanged, onOpenContact, plain }: TaskRowProps) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = task.completed_at !== null;
  const assignee = memberName(members.find((m) => m.user_id === task.assigned_to));

  async function toggleDone() {
    setBusy(true);
    const { error } = await createClient()
      .from("tasks")
      .update({ completed_at: done ? null : new Date().toISOString() })
      .eq("id", task.id);
    setBusy(false);
    if (error) toast.error(t("saveFailed"));
    else onChanged();
  }

  async function remove() {
    if (!window.confirm(t("deleteConfirm", { title: task.title }))) return;
    const { error } = await createClient().from("tasks").delete().eq("id", task.id);
    if (error) toast.error(t("saveFailed"));
    else onChanged();
  }

  return (
    <div className={cn("group/task flex items-start", plain ? "gap-2.5 py-2" : "gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2")}>
      <Checkbox
        checked={done}
        onCheckedChange={() => void toggleDone()}
        disabled={!canEdit || busy}
        aria-label={t(done ? "reopen" : "markDone", { title: task.title })}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p
          className={cn(
            "break-words text-sm text-foreground",
            done && "text-muted-foreground line-through",
          )}
        >
          {task.title}
        </p>
        {onOpenContact && task.contact && (
          <button
            type="button"
            onClick={() => onOpenContact(task.contact_id)}
            className="block max-w-full truncate text-xs text-primary hover:underline"
          >
            {task.contact.name || task.contact.phone}
          </button>
        )}
        <p className="text-xs text-muted-foreground">
          <span className={done ? undefined : DUE_CLASS[taskGroup(task.due_at)]}>
            {formatDue(task.due_at, locale)}
          </span>
          {assignee && ` · ${assignee}`}
        </p>
        {!done && task.customer_replied_at && (
          <p className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <MessageCircleReply className="size-3" />
            {t("customerReplied")}
          </p>
        )}
      </div>
      {canEdit && (
        <div className={cn("flex shrink-0 gap-1", plain && "pointer-fine:opacity-0 pointer-fine:group-hover/task:opacity-100 pointer-fine:group-focus-within/task:opacity-100")}>
          {!done && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label={t("edit", { title: task.title })}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <Pencil className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void remove()}
            aria-label={t("delete", { title: task.title })}
            className="rounded p-1 text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}
      {editing && (
        <TaskDialog
          contactId={task.contact_id}
          task={task}
          members={members}
          onClose={() => setEditing(false)}
          onSaved={onChanged}
        />
      )}
    </div>
  );
}
