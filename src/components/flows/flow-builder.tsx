"use client";

/**
 * The steps of a flow as a list, in the order a customer meets them. The
 * only view on a phone. State lives in `useFlowEditor()`, shared with the
 * canvas; which cards are open is the list's own.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, CircleAlert, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AddStepButton } from "./add-step-button";
import { useFlowEditor } from "./flow-editor-state";
import { NodeConfigForm } from "./forms/node-config-form";
import { NodeIconChip } from "./shared";
import { IssueLine } from "./validation-panel";

export function FlowBuilder() {
  const t = useTranslations("Flows.builder");
  const { steps, stepName, issues, flashKey, updateNodeConfig, removeNode, requestFlash } =
    useFlowEditor();
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const cards = useRef(new Map<string, HTMLDivElement>());

  // A step someone was sent to stays open.
  const [seenFlash, setSeenFlash] = useState(flashKey);
  if (flashKey !== seenFlash) {
    setSeenFlash(flashKey);
    if (flashKey) setOpened((prev) => new Set(prev).add(flashKey));
  }
  useEffect(() => {
    if (!flashKey) return;
    // After the card has opened.
    requestAnimationFrame(() =>
      cards.current.get(flashKey)?.scrollIntoView({ behavior: "smooth", block: "center" }),
    );
  }, [flashKey]);

  const toggle = (key: string) =>
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3 px-3 py-4 sm:px-6 sm:py-6">
      {steps.map((node) => {
        const key = node.node_key;
        const mine = issues.filter((i) => i.node_key === key);
        const open = opened.has(key);
        return (
          <div
            key={key}
            ref={(el) => {
              if (el) cards.current.set(key, el);
              else cards.current.delete(key);
            }}
            className={cn(
              "rounded-xl border bg-card transition-shadow duration-500",
              mine.some((i) => i.severity === "error") ? "border-red-500/40" : "border-border",
              flashKey === key && "ring-2 ring-primary ring-offset-2 ring-offset-background",
            )}
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => toggle(key)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left"
            >
              <NodeIconChip type={node.node_type} size={32} iconSize={16} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {stepName(key)}
              </span>
              {mine.length > 0 && <CircleAlert className="h-4 w-4 shrink-0 text-red-500" />}
              <ChevronDown
                className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
              />
            </button>
            {open && (
              <div className="flex flex-col gap-3 border-t border-border px-4 py-4">
                <NodeConfigForm node={node} onUpdateConfig={(patch) => updateNodeConfig(key, patch)} />
                {mine.map((i, ix) => (
                  <IssueLine key={ix} issue={i} />
                ))}
                {node.node_type !== "start" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => removeNode(key)}
                    className="self-end text-red-500 hover:bg-red-500/10 hover:text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t("removeNode")}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="self-center">
        <AddStepButton onAdded={requestFlash} />
      </div>
    </div>
  );
}
