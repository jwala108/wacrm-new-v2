'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import {
  Bot,
  RotateCcw,
  Send,
  Loader2,
  UserCircle2,
  ArrowRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { splitReply } from '@/lib/ai/split-reply';
import { Button } from '@/components/ui/button';

import { UnderstoodPanel, type Understanding } from './understood-panel';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  /** assistant-only: the chat would go to the team after this message. */
  handoff?: boolean;
  /** assistant-only: the agent would send nothing here. */
  silent?: boolean;
  /** assistant-only: a question that would be saved for the team to answer. */
  unanswered?: string;
}

export function AiPlayground({ onGoToSetup }: { onGoToSetup?: () => void }) {
  const t = useTranslations('Agents.playground');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [understood, setUnderstood] = useState<Understanding | null>(null);
  const [reading, setReading] = useState(false);
  const [isDraft, setIsDraft] = useState(false);
  // Only the newest answer counts; a slow older one is dropped.
  const readRun = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [turns, sending]);

  const readChat = async (chat: Turn[]) => {
    const run = ++readRun.current;
    setReading(true);
    try {
      const res = await fetch('/api/ai/playground/understand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: chat.map((turn) => ({
            role: turn.role,
            content: turn.content,
          })),
        }),
      });
      const data = res.ok ? await res.json() : null;
      if (run === readRun.current && data) setUnderstood(data as Understanding);
    } catch {
      // The reply is what matters here; the panel keeps its last content.
    } finally {
      if (run === readRun.current) setReading(false);
    }
  };

  const startAgain = () => {
    readRun.current += 1;
    setTurns([]);
    setUnderstood(null);
    setReading(false);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending) return;

    const next: Turn[] = [...turns, { role: 'user', content: text }];
    setTurns(next);
    setInput('');
    setSending(true);
    try {
      const res = await fetch('/api/ai/playground', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Send only role+content — the server ignores anything else.
        body: JSON.stringify({
          messages: next.map((t) => ({ role: t.role, content: t.content })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'ai_not_configured') {
          toast.error(t('notConfigured'));
        } else {
          toast.error(data.error ?? t('noReply'));
        }
        // Roll the unsent user turn back so the transcript stays clean.
        setTurns(turns);
        setInput(text);
        return;
      }
      setTurns([
        ...next,
        {
          role: 'assistant',
          content:
            typeof data.reply === 'string' && data.reply.trim()
              ? data.reply
              : '',
          handoff: Boolean(data.handoff),
          silent: Boolean(data.silent),
          unanswered: data.unanswered?.[0]?.question,
        },
      ]);
      setIsDraft(data.draft === true);
      void readChat(next);
    } catch {
      toast.error(t('unreachable'));
      setTurns(turns);
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="border-border bg-card flex h-[68vh] min-h-[420px] flex-col rounded-xl border">
        {/* Header */}
        <div className="border-border flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <Bot className="text-primary h-4 w-4" />
            <span className="text-foreground text-sm font-medium">
              {t('title')}
            </span>
            <span className="text-muted-foreground text-xs">
              {t(isDraft ? 'draftAnswers' : 'subtitle')}
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={startAgain}
            disabled={turns.length === 0 || sending}
            className="text-muted-foreground"
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> {t('reset')}
          </Button>
        </div>

        {/* Transcript */}
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
          {turns.length === 0 && (
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center text-center text-sm">
              <Bot className="text-muted-foreground/60 mb-2 h-8 w-8" />
              <p>{t('emptyTitle')}</p>
              <p className="mt-1 text-xs">{t('emptyDesc')}</p>
              {onGoToSetup && (
                <Button
                  variant="link"
                  size="sm"
                  onClick={onGoToSetup}
                  className="mt-1 h-auto p-0 text-xs"
                >
                  {t('goToSetup')} <ArrowRight className="ml-1 h-3 w-3" />
                </Button>
              )}
            </div>
          )}

          {turns.map((turn, i) => (
            <div
              key={i}
              className={cn(
                'flex gap-2',
                turn.role === 'user' ? 'justify-end' : 'justify-start'
              )}
            >
              {turn.role === 'assistant' && (
                <Bot className="text-primary mt-1 h-5 w-5 shrink-0" />
              )}
              <div className="flex max-w-[80%] flex-col items-start gap-1">
                {/* A reply can go out as two messages; notes stay on the last. */}
                {turn.role === 'assistant' &&
                  splitReply(turn.content)
                    .slice(0, -1)
                    .map((part) => (
                      <p
                        key={part}
                        className="bg-muted text-foreground rounded-2xl rounded-bl-sm px-3.5 py-2 text-sm whitespace-pre-wrap"
                      >
                        {part}
                      </p>
                    ))}
                <div
                  className={cn(
                    'rounded-2xl px-3.5 py-2 text-sm',
                    turn.role === 'user'
                      ? 'bg-primary text-primary-foreground rounded-br-sm'
                      : 'bg-muted text-foreground rounded-bl-sm'
                  )}
                >
                  {turn.content && (
                    <p className="whitespace-pre-wrap">
                      {turn.role === 'user'
                        ? turn.content
                        : splitReply(turn.content).at(-1)}
                    </p>
                  )}
                  {turn.silent && (
                    <p className="text-muted-foreground text-xs">
                      {t('silent')}
                    </p>
                  )}
                  {turn.role === 'assistant' && turn.handoff && (
                    <p
                      className={cn(
                        'flex items-center gap-1 text-xs text-amber-500',
                        turn.content &&
                          'border-border/50 mt-1.5 border-t pt-1.5'
                      )}
                    >
                      <UserCircle2 className="h-3.5 w-3.5" />
                      {t('handoff')}
                    </p>
                  )}
                  {turn.unanswered && (
                    <p className="border-border/50 text-muted-foreground mt-1.5 border-t pt-1.5 text-xs">
                      {t('unanswered', { question: turn.unanswered })}
                    </p>
                  )}
                </div>
              </div>
              {turn.role === 'user' && (
                <UserCircle2 className="text-muted-foreground mt-1 h-5 w-5 shrink-0" />
              )}
            </div>
          ))}

          {sending && (
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Bot className="text-primary h-5 w-5" />
              <Loader2 className="h-4 w-4 animate-spin" /> {t('thinking')}
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-border flex items-end gap-2 border-t p-3">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('placeholder')}
            rows={1}
            className="border-border bg-muted text-foreground placeholder-muted-foreground focus:border-primary/50 flex-1 resize-none rounded-xl border px-4 py-2.5 text-sm outline-none"
          />
          <Button
            size="sm"
            onClick={send}
            disabled={!input.trim() || sending}
            className="h-9 w-9 shrink-0 p-0"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
      <UnderstoodPanel data={understood} loading={reading} />
    </div>
  );
}
