"use client";

/**
 * What still stops the flow from being switched on, below both views. A
 * line about a step takes you to that step.
 */

import { CircleAlert, CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { ValidationIssue } from "@/lib/flows/validate";
import { useFlowEditor } from "./flow-editor-state";
import { truncate } from "./shared";

export function ValidationPanel() {
  const { state, issues, requestFlash } = useFlowEditor();
  const t = useTranslations("Flows.validation");

  if (issues.length === 0) {
    if (state.status === "active") return null;
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        {t("noIssues")}
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2">
      <p className="mb-1 text-xs font-medium text-foreground">{t("summary", { count: issues.length })}</p>
      <div className="flex max-h-28 flex-col overflow-y-auto">
        {issues.map((i, ix) => (
          <IssueLine key={ix} issue={i} onJump={requestFlash} />
        ))}
      </div>
    </div>
  );
}

/** One line; with `onJump` a line about a step is a button. */
export function IssueLine({
  issue,
  onJump,
}: {
  issue: ValidationIssue;
  onJump?: (key: string) => void;
}) {
  const { stepName } = useFlowEditor();
  const body = (
    <>
      <CircleAlert
        className={cn(
          "mt-0.5 h-3 w-3 shrink-0",
          issue.severity === "error" ? "text-red-500" : "text-amber-500",
        )}
      />
      <span className="min-w-0 flex-1">
        {onJump && issue.node_key && (
          <span className="font-medium">{truncate(stepName(issue.node_key), 40)} </span>
        )}
        {issue.message}
      </span>
    </>
  );
  const line = "flex w-full items-start gap-2 rounded-md px-1 py-1 text-left text-xs text-foreground";
  return issue.node_key && onJump ? (
    <button type="button" onClick={() => onJump(issue.node_key!)} className={cn(line, "hover:bg-muted")}>
      {body}
    </button>
  ) : (
    <p className={line}>{body}</p>
  );
}
