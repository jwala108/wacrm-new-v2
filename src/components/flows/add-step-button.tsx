"use client";

import { Fragment } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFlowEditor } from "./flow-editor-state";
import { NODE_META, NodeIconChip, groupNodeTypesByCategory, type NodeType } from "./shared";

export function AddStepButton({ onAdded }: { onAdded: (key: string) => void }) {
  const t = useTranslations("Flows.builder");
  const { state, addNode } = useFlowEditor();
  // One start is enough.
  const types = (Object.keys(NODE_META) as NodeType[]).filter(
    (type) => type !== "start" || state.nodes.length === 0,
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-[13px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary-hover">
        <Plus className="h-4 w-4" />
        {t("addNode")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[268px] p-1.5">
        {groupNodeTypesByCategory(types).map((group, i) => (
          // DropdownMenuLabel throws without a DropdownMenuGroup (issue #336).
          <Fragment key={group.id}>
            {i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuGroup>
              <DropdownMenuLabel className="px-2 py-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                {t(`categories.${group.id}`)}
              </DropdownMenuLabel>
              {group.types.map((type) => (
                <DropdownMenuItem key={type} onClick={() => onAdded(addNode(type))} className="gap-3 py-2">
                  <NodeIconChip type={type} size={28} iconSize={16} className="rounded-md" />
                  <span className="flex flex-col">
                    <span className="text-[13px] font-semibold">{t(`nodes.${type}.label`)}</span>
                    <span className="text-[11.5px] text-muted-foreground">{t(`nodes.${type}.blurb`)}</span>
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
