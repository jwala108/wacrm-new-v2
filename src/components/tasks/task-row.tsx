"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { EllipsisVertical, MessageCircleReply, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { CallButton } from "@/components/inbox/call-button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Contact } from "@/types";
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
  /** Shows a call button on a phone, and then asks how the call went. */
  onCall?: (contact: Contact) => void;
}

export function TaskRow({ task, members, canEdit, onChanged, onOpenContact, plain, onCall }: TaskRowProps) {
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
    <div className={cn("group/task flex items-start", plain ? "gap-2.5 py-2" : "gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2 max-lg:items-center max-lg:rounded-2xl max-lg:bg-card max-lg:py-3")}>
      <Checkbox
        checked={done}
        onCheckedChange={() => void toggleDone()}
        disabled={!canEdit || busy}
        aria-label={t(done ? "reopen" : "markDone", { title: task.title })}
        className={cn("mt-0.5", !plain && "max-lg:mt-0 max-lg:size-7 max-lg:rounded-full max-lg:[&_svg]:size-4.5")}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p
          className={cn(
            "break-words text-sm text-foreground",
            !plain && "max-lg:text-base",
            done && "text-muted-foreground line-through",
          )}
        >
          {task.title}
        </p>
        {onOpenContact && task.contact && (
          <button
            type="button"
            onClick={() => onOpenContact(task.contact_id)}
            className="block max-w-full truncate text-xs text-primary hover:underline max-lg:min-h-7 max-lg:text-[15px]"
          >
            {task.contact.name || task.contact.phone}
          </button>
        )}
        <p className={cn("text-xs text-muted-foreground", !plain && "max-lg:text-[13px]")}>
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
      {!plain && !done && onCall && task.contact && (
        <CallButton
          contact={task.contact}
          name={task.contact.name || task.contact.phone}
          onCall={canEdit ? onCall : undefined}
          className="size-11 border-0 bg-primary-soft text-primary lg:hidden"
        />
      )}
      {canEdit && !plain && (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={t("actions", { title: task.title })} className="-mr-2 flex h-11 w-8 items-center justify-center rounded-full text-muted-foreground lg:hidden">
            <EllipsisVertical className="size-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {!done && <DropdownMenuItem onClick={() => setEditing(true)}><Pencil />{t("change")}</DropdownMenuItem>}
            <DropdownMenuItem variant="destructive" onClick={() => void remove()}><Trash2 />{t("remove")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {canEdit && (
        <div className={cn("flex shrink-0 gap-1", !plain && "max-lg:hidden", plain && "pointer-fine:opacity-0 pointer-fine:group-hover/task:opacity-100 pointer-fine:group-focus-within/task:opacity-100")}>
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
