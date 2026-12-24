"use client";

import { useMemo } from "react";
import type { Deal, PipelineStage } from "@/types";
import { BoardColumn, BoardFrame, DraggableCard } from "./board-frame";
import { DealCard } from "./deal-card";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { useTranslations } from "next-intl";

interface PipelineBoardProps {
  stages: PipelineStage[];
  deals: Deal[];
  onDealMoved: (dealId: string, newStageId: string) => void;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
}

export function PipelineBoard({
  stages,
  deals,
  onDealMoved,
  onAddDeal,
  onEditDeal,
}: PipelineBoardProps) {
  const t = useTranslations("Pipelines.board");
  const { defaultCurrency } = useAuth();

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages],
  );

  const dealsByStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const stage of sortedStages) map.set(stage.id, []);
    for (const deal of deals) {
      const bucket = map.get(deal.stage_id);
      if (bucket) bucket.push(deal);
    }
    return map;
  }, [sortedStages, deals]);

  function overlay(id: string) {
    const deal = deals.find((d) => d.id === id);
    if (!deal) return null;
    return (
      <DealCard
        deal={deal}
        stage={sortedStages.find((s) => s.id === deal.stage_id) ?? null}
        onEdit={() => {}}
        isOverlay
      />
    );
  }

  function handleDrop(dealId: string, stageId: string) {
    const deal = deals.find((d) => d.id === dealId);
    if (!deal || deal.stage_id === stageId) return;
    onDealMoved(dealId, stageId);
  }

  return (
    <BoardFrame overlay={overlay} onDrop={handleDrop}>
      {sortedStages.map((stage) => {
        const stageDeals = dealsByStage.get(stage.id) ?? [];
        return (
          <BoardColumn
            key={stage.id}
            stage={stage}
            count={stageDeals.length}
            note={formatCurrency(stageDeals.reduce((s, d) => s + Number(d.value || 0), 0), defaultCurrency)}
            hint={t("dropDealHere")}
            footer={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onAddDeal(stage.id)}
                className="mt-3 w-full justify-start border border-dashed border-border bg-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
              >
                <Plus className="mr-1 h-3 w-3" />
                {t("addDeal")}
              </Button>
            }
          >
            {stageDeals.map((deal) => (
              <DraggableCard key={deal.id} id={deal.id}>
                <DealCard deal={deal} stage={stage} onEdit={onEditDeal} />
              </DraggableCard>
            ))}
          </BoardColumn>
        );
      })}
    </BoardFrame>
  );
}
