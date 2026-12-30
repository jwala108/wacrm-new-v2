'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { ScoreSettings } from '@/lib/ai/lead-score';
import type { AgentDraft } from '@/lib/ai/agent-draft';
import type { AiProvider } from '@/lib/ai/types';
import type { StageMode } from '@/lib/ai/stage-rules';
import type { KnowledgeSection } from '@/lib/ai/sections';

export interface AgentConfig {
  configured: boolean;
  has_key?: boolean;
  has_embeddings_key?: boolean;
  provider?: AiProvider;
  model?: string;
  /** A model of the platform or agency, by the name it has there. */
  model_id?: string | null;
  model_name?: string | null;
  models?: { id: string; name: string; about: string; price_read: number; price_wrote: number; billed: boolean }[];
  /** A key of one's own may be used. */
  own_key?: boolean;
  /** Waits for "Go live", see src/lib/ai/agent-draft.ts. */
  draft?: AgentDraft | null;
  has_draft?: boolean;
  base_url?: string | null;
  system_prompt?: string | null;
  is_active?: boolean;
  auto_reply_enabled?: boolean;
  auto_reply_max_per_conversation?: number;
  handoff_agent_id?: string | null;
  handoff_message?: string | null;
  draft_enabled?: boolean;
  resume_after_hours?: number;
  reply_count_reset_hours?: number;
}

export interface StageRow {
  id: string;
  name: string;
  color: string;
  meta_event: string | null;
  is_default: boolean;
  mode: StageMode;
  rule: string;
  sent_text: string;
}

export interface SuggestionRow {
  id: string;
  contact_id: string;
  conversation_id: string | null;
  stage_id: string;
  previous_stage_id: string | null;
  quotes: string[];
  status: string;
  contact: { name: string | null; phone: string | null } | null;
}

export interface StagesData {
  stages: StageRow[];
  pending: SuggestionRow[];
  recent: SuggestionRow[];
}

export interface AgentSetupData {
  config: AgentConfig;
  sections: KnowledgeSection[];
  stages: StagesData;
  score: ScoreSettings;
}

/** What every Setup screen gets. */
export interface PanelProps {
  data: AgentSetupData;
  canEdit: boolean;
  onBack: () => void;
  /** Load everything again after a save. */
  reload: () => Promise<void>;
  /** Not there for who may not see it. */
  onExam?: () => void;
}

export function isAgentOn(config: AgentConfig): boolean {
  return Boolean(
    config.configured && config.is_active && config.auto_reply_enabled
  );
}

export function openQuestionCount(sections: KnowledgeSection[]): number {
  return sections
    .filter((s) => s.is_active)
    .reduce((n, s) => n + s.questions.filter((q) => !q.answer).length, 0);
}

/** Call one of our own routes; throws an Error with a message to show. */
export async function api<T = unknown>(
  url: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
  body?: unknown
): Promise<T> {
  const res = await fetch(url, {
    method,
    cache: 'no-store',
    headers:
      body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? '');
  return data as T;
}

/** Message of a failed `api` call, or the fallback when it has none. */
export function errorText(err: unknown, fallback: string): string {
  // A failed fetch is a TypeError with browser wording nobody can use.
  return err instanceof Error && err.message && !(err instanceof TypeError)
    ? err.message
    : fallback;
}

export function Box({
  children,
  className,
  tone = 'plain',
}: {
  children: ReactNode;
  className?: string;
  tone?: 'plain' | 'attention' | 'active';
}) {
  return (
    <section
      className={cn(
        'bg-card text-card-foreground rounded-xl border p-4 text-sm sm:p-5',
        tone === 'plain' && 'border-border',
        tone === 'attention' && 'border-amber-500/40 bg-amber-500/10',
        tone === 'active' && 'border-primary/60',
        className
      )}
    >
      {children}
    </section>
  );
}

export function BoxHead({
  title,
  hint,
}: {
  title: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="mb-3">
      <h3 className="text-foreground text-base font-semibold">{title}</h3>
      {hint ? (
        <p className="text-muted-foreground mt-0.5 text-sm">{hint}</p>
      ) : null}
    </div>
  );
}

export function PanelFrame({
  title,
  description,
  onBack,
  backLabel,
  aside,
  canEdit,
  children,
}: {
  title: string;
  description: string;
  /** Where "back" goes, when that is not the overview. */
  backLabel?: string;
  /** Beside the title. */
  aside?: ReactNode;
  onBack: () => void;
  canEdit: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('Agents.setup');
  return (
    <div>
      <button
        type="button"
        onClick={onBack}
        className="text-primary focus-visible:ring-ring -ml-1 inline-flex items-center gap-0.5 rounded text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
      >
        <ChevronLeft className="h-4 w-4" /> {backLabel ?? t('back')}
      </button>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-foreground text-xl font-semibold tracking-tight">
          {title}
        </h2>
        {aside ? <div className="flex items-center gap-3">{aside}</div> : null}
      </div>
      <p className="text-muted-foreground mt-0.5 mb-4 text-sm">{description}</p>
      {!canEdit && (
        <p className="border-border bg-muted/40 text-muted-foreground mb-4 rounded-md border px-3 py-2 text-sm">
          {t('adminOnly')}
        </p>
      )}
      <div className="space-y-4">{children}</div>
    </div>
  );
}
