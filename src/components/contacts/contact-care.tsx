"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { LeadOwner } from "@/components/leads/lead-owner";
import { Act, PanelLine, PanelRow } from "@/components/leads/panel-parts";
import { TaskDialog } from "@/components/tasks/task-dialog";
import { TaskRow } from "@/components/tasks/task-row";
import { useCan } from "@/hooks/use-can";
import { useMembers } from "@/hooks/use-members";
import { createClient } from "@/lib/supabase/client";
import type { Task } from "@/lib/tasks/tasks";

/** What is still to do for a contact, and who handles it. */
export function ContactCare({
  contactId,
  version,
  onChanged,
}: {
  contactId: string;
  /** Load again when it changes. */
  version: number;
  onChanged: () => void;
}) {
  const t = useTranslations("Tasks");
  const canEdit = useCan("send-messages");
  const members = useMembers();
  // Carries its contact: a slow answer must not show under the next one.
  const [tasks, setTasks] = useState<{ contactId: string; rows: Task[] } | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from("tasks")
      .select("*")
      .eq("contact_id", contactId)
      .is("completed_at", null)
      .order("due_at");
    if (data) setTasks({ contactId, rows: data as Task[] });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const supabase = createClient();
    const channel = supabase
      .channel(`contact-care:${contactId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks", filter: `contact_id=eq.${contactId}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [contactId, load, version]);

  const changed = () => {
    void load();
    onChanged();
  };
  const openTasks = tasks?.contactId === contactId ? tasks.rows : [];
  const add = canEdit && <Act onClick={() => setAdding(true)}>{t("add")}</Act>;

  return (
    <div data-testid="contact-care">
      <PanelRow label={t("title")}>
        {openTasks.length === 0 ? (
          <PanelLine>{add || <span className="text-muted-foreground">{t("noneForContact")}</span>}</PanelLine>
        ) : (
          <>
            {openTasks.map((task) => (
              <TaskRow key={task.id} plain task={task} members={members} canEdit={canEdit} onChanged={changed} />
            ))}
            {add}
          </>
        )}
      </PanelRow>
      <LeadOwner contactId={contactId} openTasks={openTasks.length} version={version} onChanged={changed} />
      {adding && (
        <TaskDialog
          contactId={contactId}
          members={members}
          onClose={() => setAdding(false)}
          onSaved={changed}
        />
      )}
    </div>
  );
}
