"use client";

import { Fragment, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Loader2,
  CircleCheck,
  CircleAlert,
  Clock,
  UserPlus,
  PlayCircle,
  CircleSlash,
  PauseCircle,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import { format, formatDistance } from "date-fns";

import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useStepNames, type BuilderNode } from "@/components/flows/shared";

/**
 * Run history viewer.
 *
 * Lists the 50 most recent runs for a flow, newest first. Each row
 * collapses to a one-liner (contact + status + time); expanding shows
 * the customer's answers and what happened, step by step.
 */

interface RunRow {
  id: string;
  status:
    | "active"
    | "completed"
    | "handed_off"
    | "timed_out"
    | "paused_by_agent"
    | "cancelled"
    | "failed";
  current_node_key: string | null;
  started_at: string;
  last_advanced_at: string;
  ended_at: string | null;
  end_reason: string | null;
  vars: Record<string, unknown>;
  reprompt_count: number;
  contact: { id: string; name: string | null; phone: string } | null;
}

interface EventRow {
  flow_run_id: string;
  event_type: string;
  node_key: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

const STATUS_META: Record<
  RunRow["status"],
  { classes: string; icon: typeof Clock }
> = {
  active: {
    classes: "border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    icon: PlayCircle,
  },
  completed: {
    classes: "border-border bg-muted text-muted-foreground",
    icon: CircleCheck,
  },
  handed_off: {
    classes: "border-amber-600/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    icon: UserPlus,
  },
  timed_out: {
    classes: "border-border bg-muted/60 text-muted-foreground",
    icon: Clock,
  },
  paused_by_agent: {
    classes: "border-border bg-muted text-muted-foreground",
    icon: PauseCircle,
  },
  cancelled: {
    classes: "border-border bg-muted/60 text-muted-foreground",
    icon: CircleSlash,
  },
  failed: {
    classes: "border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-300",
    icon: CircleAlert,
  },
};

export default function FlowRunsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const t = useTranslations("Flows.logs");
  const tEdit = useTranslations("Flows.edit");

  const [flow, setFlow] = useState<{ id: string; name: string; entry_node_id: string | null } | null>(null);
  const [nodes, setNodes] = useState<BuilderNode[]>([]);
  const { stepName } = useStepNames(nodes, flow?.entry_node_id ?? null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!params.id) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/flows/${params.id}/runs`);
        if (res.status === 404) {
          if (!cancelled) setNotFound(true);
          return;
        }
        if (!res.ok) throw new Error(`Failed: ${res.status}`);
        const json = (await res.json()) as {
          flow: { id: string; name: string; entry_node_id: string | null };
          nodes: BuilderNode[];
          runs: RunRow[];
          events: EventRow[];
        };
        if (!cancelled) {
          setFlow(json.flow);
          setNodes(json.nodes ?? []);
          setRuns(json.runs ?? []);
          setEvents(json.events ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          toast.error(t("loadError"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  function toggle(runId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (notFound || !flow) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-sm text-muted-foreground">{tEdit("notFound")}</p>
        <button
          type="button"
          onClick={() => router.push("/flows")}
          className="text-sm text-primary hover:opacity-80"
        >
          {tEdit("backToFlows")}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <button
        type="button"
        onClick={() => router.push(`/flows/${flow.id}`)}
        className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3 w-3" />
        {flow.name}
      </button>
      <h1 className="text-xl font-semibold text-foreground">{t("title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("description")}
      </p>

      {runs.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-border bg-card/50 px-6 py-12 text-center text-sm text-muted-foreground">
          {t("emptyState")}
        </div>
      ) : (
        <div className="mt-6 flex flex-col gap-2">
          {runs.map((run) => (
            <RunCard
              key={run.id}
              run={run}
              events={events.filter((e) => e.flow_run_id === run.id)}
              expanded={expanded.has(run.id)}
              onToggle={() => toggle(run.id)}
              nodes={nodes}
              stepName={stepName}
              t={t}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function RunCard({
  run,
  events,
  expanded,
  onToggle,
  nodes,
  stepName,
  t,
}: {
  run: RunRow;
  events: EventRow[];
  expanded: boolean;
  onToggle: () => void;
  nodes: BuilderNode[];
  stepName: (key: string) => string;
  t: ReturnType<typeof useTranslations>;
}) {
  const meta = STATUS_META[run.status];
  const dateLocale = getDateLocale(useLocale());
  const StatusIcon = meta.icon;
  const contactLabel =
    run.contact?.name?.trim() || run.contact?.phone || t("unknownContact");
  const duration = run.ended_at
    ? formatDistance(new Date(run.ended_at), new Date(run.started_at), {
        locale: dateLocale,
        addSuffix: false,
      })
    : null;
  // Entering a step says nothing by itself, unless something was done there.
  const lines = events.filter(
    (ev) =>
      ev.event_type !== "node_entered" ||
      ev.payload.captured_key ||
      nodes.some((n) => n.node_key === ev.node_key && n.node_type === "set_tag"),
  );
  return (
    <div className="rounded-lg border border-border bg-card">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">
              {contactLabel}
            </span>
            <Badge variant="outline" className={cn("gap-1", meta.classes)}>
              <StatusIcon className="h-3 w-3" />
              {t(
                run.status === "active"
                  ? "statusActive"
                  : run.status === "completed"
                  ? "statusCompleted"
                  : run.status === "handed_off"
                  ? "statusHandedOff"
                  : run.status === "timed_out"
                  ? "statusTimedOut"
                  : run.status === "paused_by_agent"
                  ? "statusPaused"
                  : run.status === "cancelled"
                  ? "statusCancelled"
                  : "statusFailed"
              )}
            </Badge>
            {run.status === "active" && run.current_node_key && (
              <span className="truncate text-xs text-muted-foreground">
                {t("atNode", { node: stepName(run.current_node_key) })}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span>{t("started", { time: format(new Date(run.started_at), "PP p", { locale: dateLocale }) })}</span>
            {run.reprompt_count > 0 && (
              <span>· {t("reprompts", { count: run.reprompt_count })}</span>
            )}
            {duration && <span>· {t("ranFor", { duration })}</span>}
          </div>
        </div>
      </button>
      {expanded && (
        <div className="border-t border-border px-4 py-3">
          {Object.keys(run.vars).length > 0 && (
            <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
              {Object.entries(run.vars).map(([name, answer]) => (
                <Fragment key={name}>
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="min-w-0 break-words text-foreground">{String(answer)}</dd>
                </Fragment>
              ))}
            </dl>
          )}
          <div className="flex flex-col gap-1">
            {lines.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("noEvents")}
              </p>
            ) : (
              lines.map((ev, ix) => <EventLine key={ix} ev={ev} stepName={stepName} t={t} />)
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const EVENTS = [
  "started",
  "message_sent",
  "reply_received",
  "fallback_fired",
  "handoff",
  "timeout",
  "error",
  "completed",
] as const;

function EventLine({
  ev,
  stepName,
  t,
}: {
  ev: EventRow;
  stepName: (key: string) => string;
  t: ReturnType<typeof useTranslations>;
}) {
  const known = EVENTS.find((e) => e === ev.event_type);
  const detail = ev.payload.captured_key ?? ev.payload.note ?? ev.payload.detail;
  return (
    <div className="flex items-start gap-3 px-1 py-1 text-xs">
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {format(new Date(ev.created_at), "HH:mm:ss")}
      </span>
      <span className="min-w-0 break-words">
        <span className={known === "error" ? "text-red-600 dark:text-red-400" : "text-foreground"}>
          {known
            ? t(`events.${known}`)
            : t(ev.payload.captured_key ? "events.answer_saved" : "events.step_done")}
        </span>
        {ev.node_key && known !== "started" && known !== "completed" && (
          <span className="text-muted-foreground"> · {stepName(ev.node_key)}</span>
        )}
        {detail != null && <span className="block text-muted-foreground">{String(detail)}</span>}
      </span>
    </div>
  );
}
