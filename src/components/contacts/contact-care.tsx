"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { BellOff, Plus } from "lucide-react";
import { toast } from "sonner";

import { MemberSelect } from "@/components/contacts/member-select";
import { TaskDialog } from "@/components/tasks/task-dialog";
import { TaskRow } from "@/components/tasks/task-row";
import { useCan } from "@/hooks/use-can";
import { useMembers } from "@/hooks/use-members";
import { useAuth } from "@/hooks/use-auth";
import { setOptOut, type OptOutSource } from "@/lib/contacts/opt-out";
import { createClient } from "@/lib/supabase/client";
import type { Task } from "@/lib/tasks/tasks";

interface CareRow {
  owner_id: string | null;
  opted_out_at: string | null;
  opted_out_source: OptOutSource | null;
}

/** Who looks after a contact, what is still to do, and whether offers may go out. */
export function ContactCare({
  contactId,
  onUpdated,
}: {
  contactId: string;
  onUpdated?: () => void;
}) {
  const t = useTranslations("Contacts.care");
  const tTasks = useTranslations("Tasks");
  const { accountId } = useAuth();
  const canEdit = useCan("send-messages");
  const members = useMembers();
  // Both carry the contact they belong to: a slow answer for the contact
  // before must not show under this one.
  const [care, setCare] = useState<(CareRow & { contactId: string }) | null>(null);
  const [tasks, setTasks] = useState<{ contactId: string; rows: Task[] } | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [contact, open] = await Promise.all([
      supabase
        .from("contacts")
        .select("owner_id, opted_out_at, opted_out_source")
        .eq("id", contactId)
        .maybeSingle(),
      supabase
        .from("tasks")
        .select("*")
        .eq("contact_id", contactId)
        .is("completed_at", null)
        .order("due_at"),
    ]);
    if (contact.data) setCare({ ...(contact.data as CareRow), contactId });
    if (open.data) setTasks({ contactId, rows: open.data as Task[] });
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // A customer's STOP or reply shows up without a refresh.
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
  }, [contactId, load]);

  const changed = () => {
    void load();
    onUpdated?.();
  };

  async function changeOwner(ownerId: string | null) {
    const { error } = await createClient().rpc("set_contact_owner", {
      p_contact_ids: [contactId],
      p_owner_id: ownerId,
    });
    if (error) toast.error(t("ownerFailed"));
    else toast.success(t("ownerSaved"));
    changed();
  }

  async function toggleOptOut(optedOut: boolean) {
    if (!accountId) return;
    if (!window.confirm(t(optedOut ? "optInConfirm" : "optOutConfirm"))) return;
    try {
      await setOptOut(createClient(), accountId, contactId, optedOut ? null : "manual");
    } catch {
      toast.error(t("optOutFailed"));
    }
    changed();
  }

  const row = care?.contactId === contactId ? care : null;
  const openTasks = tasks?.contactId === contactId ? tasks.rows : [];
  const optedOut = Boolean(row?.opted_out_at);

  return (
    <div className="space-y-4" data-testid="contact-care">
      <div className="space-y-1">
        <p className="px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {t("owner")}
        </p>
        <MemberSelect
          aria-label={t("owner")}
          members={members}
          value={row?.owner_id ?? null}
          onChange={(id) => void changeOwner(id)}
          emptyLabel={t("noOwner")}
          disabled={!canEdit || !row}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {tTasks("title")}
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10"
            >
              <Plus className="size-3" />
              {tTasks("add")}
            </button>
          )}
        </div>
        {openTasks.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">{tTasks("noneForContact")}</p>
        ) : (
          openTasks.map((task) => (
            <TaskRow key={task.id} task={task} members={members} canEdit={canEdit} onChanged={changed} />
          ))
        )}
      </div>

      {row && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
          {optedOut ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive">
              <BellOff className="size-3" />
              {t("optedOut")}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("getsOffers")}</span>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => void toggleOptOut(optedOut)}
              className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              {t(optedOut ? "optIn" : "optOut")}
            </button>
          )}
          {optedOut && row.opted_out_source && (
            <p className="basis-full text-muted-foreground">{t(`source.${row.opted_out_source}`)}</p>
          )}
        </div>
      )}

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
