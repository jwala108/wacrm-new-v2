"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ClipboardCheck, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { useShows } from "@/hooks/use-view";
import { AfterCallDialog } from "@/components/inbox/after-call-dialog";
import { HeaderActions } from "@/components/layout/header-actions";
import type { Contact } from "@/types";
import { ContactDetailView } from "@/components/contacts/contact-detail-view";
import { NeedsYouTab } from "@/components/tasks/needs-you-tab";
import { TaskDialog } from "@/components/tasks/task-dialog";
import { TaskRow } from "@/components/tasks/task-row";
import { UnmessagedLeads } from "@/components/tasks/unmessaged-leads";
import { Button } from "@/components/ui/button";
import { Segments } from "@/components/ui/segments";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useMembers } from "@/hooks/use-members";
import { createClient } from "@/lib/supabase/client";
import { countNeeds } from "@/lib/tasks/needs";
import { taskGroup, type Task, type TaskGroup } from "@/lib/tasks/tasks";
import { cn } from "@/lib/utils";

const GROUPS: TaskGroup[] = ["overdue", "today", "upcoming"];
const VIEWS = ["tasks", "needs-you", "unmessaged"] as const;
type View = (typeof VIEWS)[number];
const DONE_SHOWN = 50;
const OPEN_SHOWN = 500;

export default function TasksPage() {
  const t = useTranslations("Tasks");
  const { user, accountId } = useAuth();
  const canEdit = useCan("send-messages");
  const members = useMembers();
  const params = useSearchParams();
  const router = useRouter();
  const shows = useShows();
  const has = (v: View) => v === "tasks" || shows(v === "needs-you" ? "tasks.needs" : "tasks.unmessaged");
  const view: View = VIEWS.find((v) => v === params.get("tab") && has(v)) ?? "tasks";
  const [needs, setNeeds] = useState(0);
  const [adding, setAdding] = useState(params.get("new") === "1");
  const [calling, setCalling] = useState<Contact | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [showDone, setShowDone] = useState(false);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [contactId, setContactId] = useState<string | null>(null);
  // Tasks move from "today" to "overdue" while the page is open.
  const [now, setNow] = useState(() => new Date());

  const userId = user?.id;
  const load = useCallback(async () => {
    if (!accountId || !userId) return;
    let query = createClient()
      .from("tasks")
      .select("*, contact:contacts(*)")
      .eq("account_id", accountId);
    if (scope === "mine") query = query.eq("assigned_to", userId);
    const { data, error } = showDone
      ? await query
          .not("completed_at", "is", null)
          .order("completed_at", { ascending: false })
          .limit(DONE_SHOWN)
      : await query.is("completed_at", null).order("due_at").limit(OPEN_SHOWN);
    if (error) {
      toast.error(t("loadFailed"));
      return;
    }
    setNow(new Date());
    setTasks(data as Task[]);
  }, [accountId, userId, scope, showDone, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const clock = window.setInterval(() => setNow(new Date()), 60_000);
    if (!accountId) return () => window.clearInterval(clock);
    const supabase = createClient();
    const channel = supabase
      .channel(`tasks:${accountId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "tasks", filter: `account_id=eq.${accountId}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      window.clearInterval(clock);
      void supabase.removeChannel(channel);
    };
  }, [accountId, load]);

  const loadNeeds = useCallback(() => {
    void countNeeds(createClient()).then(setNeeds, () => {});
  }, []);
  useEffect(loadNeeds, [loadNeeds]);

  // The number on the tab; the list itself keeps it up to date once open.
  useEffect(() => {
    void createClient().rpc("unmessaged_leads", { p_limit: 1 }).then(({ data }) => data && setWaiting(data.todo));
  }, []);

  const row = (task: Task) => (
    <TaskRow
      key={task.id}
      task={task}
      members={members}
      canEdit={canEdit}
      onChanged={load}
      onOpenContact={setContactId}
      onCall={setCalling}
    />
  );
  const tab = (active: boolean) =>
    cn(
      "rounded-full border px-3 py-1 text-xs max-lg:h-9 max-lg:px-3.5 max-lg:text-[15px]",
      active
        ? "border-primary bg-primary/10 text-primary"
        : "border-border text-muted-foreground hover:bg-muted",
    );

  return (
    <div className="mx-auto max-w-3xl space-y-6 max-lg:space-y-4">
      {canEdit && (
        <HeaderActions>
          <Button size="icon" aria-label={t("add")} onClick={() => setAdding(true)} className="size-10 rounded-full"><Plus className="size-5" /></Button>
        </HeaderActions>
      )}
      <div className="max-lg:hidden flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
        </div>
        {canEdit && (
          <Button onClick={() => setAdding(true)}>
            <Plus /> {t("add")}
          </Button>
        )}
      </div>
      <Segments
        label={t("title")}
        value={view}
        onPick={(v) => router.replace(v === "tasks" ? "/tasks" : `/tasks?tab=${v}`, { scroll: false })}
        options={([
          { value: "tasks", label: t("title") },
          { value: "needs-you", label: needs ? t("needsTab", { count: needs }) : t("needs.title") },
          { value: "unmessaged", label: waiting ? t("unmessagedTab", { count: waiting }) : t("unmessaged.title") },
        ] as const).filter((o) => has(o.value))}
      />
      {view === "unmessaged" ? <UnmessagedLeads source={params.get("source") ?? ""} onCount={setWaiting} />
      : view === "needs-you" ? <NeedsYouTab canEdit={canEdit} onChanged={loadNeeds} />
      : <>
      <div className="flex flex-wrap items-center gap-2">
        {(["mine", "all"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)} className={tab(scope === s)}>
            {t(`scope.${s}`)}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={showDone}
          onClick={() => setShowDone((v) => !v)}
          className={cn(tab(showDone), "ml-auto")}
        >
          {t("showDone")}
        </button>
      </div>

      {tasks === null ? (
        <Loader2 className="mx-auto size-6 animate-spin text-primary" />
      ) : tasks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
          <ClipboardCheck className="size-8" />
          {t(showDone ? "noneDone" : "none")}
        </div>
      ) : showDone ? (
        <div className="space-y-2">{tasks.map(row)}</div>
      ) : (
        GROUPS.map((group) => {
          const rows = tasks.filter((task) => !task.completed_at && taskGroup(task.due_at, now) === group);
          if (rows.length === 0) return null;
          return (
            <section key={group} className="space-y-2">
              <h2 className={cn("text-sm font-semibold text-foreground max-lg:text-[15px]", group === "overdue" && "max-lg:text-destructive")}>
                {t(`groups.${group}`)} <span className="text-muted-foreground">({rows.length})</span>
              </h2>
              {rows.map(row)}
            </section>
          );
        })
      )}

      <ContactDetailView
        open={contactId !== null}
        onOpenChange={(open) => !open && setContactId(null)}
        contactId={contactId}
        onUpdated={load}
      />
      </>}
      {calling && <AfterCallDialog key={calling.id} contact={calling} onClose={() => setCalling(null)} onSaved={load} />}
      {adding && <TaskDialog members={members} onClose={() => setAdding(false)} onSaved={load} />}
    </div>
  );
}
