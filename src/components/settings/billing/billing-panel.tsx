'use client';

import { useState } from 'react';
import { ArrowUpRight, Download } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';

import { Waiting } from '@/components/agency/page-parts';
import { useLoad } from '@/components/agency/use-load';
import { Skeleton } from '@/components/dashboard/skeleton';
import { Hint, Pick } from '@/components/drip/parts';
import { BarChart } from '@/components/tremor/bar-chart';
import { Button } from '@/components/ui/button';
import { AI_USAGE_MODES } from '@/lib/ai/usage-modes';
import { INDIA_RATE } from '@/lib/billing/prices';
import { add, daysBetween, PERIODS, rupees, wholeRupees, type Period, type Spending, type SpendRow } from '@/lib/billing/spend';
import { cn } from '@/lib/utils';
import { SettingsPanelHead } from '../settings-panel-head';
import { BILLING_VIEWS, type BillingView } from '../settings-sections';
import { SettingsTabs } from '../settings-tabs';
import { BillsTable, useMonth } from './bills';
import { LimitDialog } from './limit-dialog';
import { CARD, downloadCsv, Figures, Meter, Part, SpendTable } from './parts';

const KINDS = ['marketing', 'utility', 'authentication', 'service', 'ads', 'other'] as const;
/** Meta's free replies in a month, for each number. */
const FREE_REPLIES = 1000;
const LINK = 'text-sm font-medium text-primary hover:underline';

const whatsapp = (r: SpendRow) => r.part === 'whatsapp';
const ai = (r: SpendRow) => r.part === 'ai';
const calling = (r: SpendRow) => r.part === 'calling';

interface Views {
  view: BillingView;
  onPick: (view: BillingView) => void;
}

/** Settings > Billing and usage. Owner and admins only, like the API. */
export function BillingPanel(props: Views) {
  const [period, setPeriod] = useState<Period>('month');
  // The key: figures of one period never stand under the name of another.
  return <Panel key={period} period={period} setPeriod={setPeriod} {...props} />;
}

function Panel({ view, onPick, period, setPeriod }: Views & { period: Period; setPeriod: (period: Period) => void }) {
  const t = useTranslations('Billing');
  const tModes = useTranslations('Agents.usage.modes');
  const { data, failed, load } = useLoad<Spending>(`/api/billing?period=${period}`);
  const [editing, setEditing] = useState(false);

  const download = () => {
    if (!data) return;
    const name = (r: SpendRow) => (calling(r) ? r.kind : r.part === 'ai' ? tModes(`${r.kind as (typeof AI_USAGE_MODES)[number]}.name`) : t(`kinds.${r.kind as (typeof KINDS)[number]}.name`));
    downloadCsv(`billing-${data.from}-${data.to}.csv`, [
      [t('day'), t('part'), t('type'), t('count'), t('free'), `${t('cost')} (INR)`],
      ...[...data.rows].sort((a, b) => a.day.localeCompare(b.day) || b.part.localeCompare(a.part)).map((r) => [
        r.day, t(`tabs.${r.part}`), name(r), String(r.count), t(r.free ? 'yes' : 'no'),
        // Nobody knows the price: an empty field, not a zero.
        r.unpriced === r.count ? '' : r.cost.toFixed(4),
      ]),
    ]);
  };

  return (
    <section className="animate-in fade-in-50 space-y-4 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          <div className="flex gap-2">
            <Pick aria-label={t('period')} value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
              {PERIODS.map((p) => <option key={p} value={p}>{t(`periods.${p}`)}</option>)}
            </Pick>
            <Button variant="outline" className="h-9" disabled={!data} onClick={download}>
              <Download className="size-4" />
              {t('download')}
            </Button>
          </div>
        }
      />
      <SettingsTabs label={t('title')} value={view} onPick={onPick} tabs={BILLING_VIEWS.map((value) => ({ value, label: t(`tabs.${value}`) }))} />
      {failed ? (
        <Waiting failed onRetry={load} />
      ) : !data ? (
        <Skeleton className="h-80 w-full rounded-xl" />
      ) : view === 'overview' ? (
        <Overview data={data} period={period} onPick={onPick} onLimit={() => setEditing(true)} />
      ) : view === 'whatsapp' ? (
        <WhatsApp data={data} period={period} />
      ) : view === 'calling' ? (
        <Calling data={data} />
      ) : (
        <Chatbot data={data} />
      )}
      {data ? <p className="text-xs text-muted-foreground">{t('beforeTax')}</p> : null}
      {editing && data ? (
        <LimitDialog limits={data.limits} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); }} />
      ) : null}
    </section>
  );
}

/** A day of the account's own calendar; it has no time zone. */
function useDay() {
  const format = useFormatter();
  return (day: string, options: { month: 'short' | 'long'; day?: 'numeric' } = { month: 'short', day: 'numeric' }) =>
    format.dateTime(new Date(day), { ...options, timeZone: 'UTC' });
}

function Unpriced({ count, part }: { count: number; part: 'whatsapp' | 'ai' }) {
  const t = useTranslations('Billing.unpriced');
  return count ? <Hint>{t(part, { count })}</Hint> : null;
}

function Overview({ data, period, onPick, onLimit }: { data: Spending; period: Period; onPick: (view: BillingView) => void; onLimit: () => void }) {
  const t = useTranslations('Billing');
  const day = useDay();
  const [list, setList] = useState(false);
  const { rows, limits, before } = data;
  const all = add(rows);
  const parts = { whatsapp: add(rows, whatsapp), ai: add(rows, ai), calling: add(rows, calling) };
  const days = daysBetween(data.from, data.to);
  const month = day(data.from, { month: 'long' });
  const change = before?.cost ? Math.round((all.cost / before.cost - 1) * 100) : null;
  const [year, number] = data.from.split('-').map(Number);
  const inMonth = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const percent = limits.total ? (all.cost / limits.total) * 100 : 0;

  const names = { whatsapp: t('tabs.whatsapp'), ai: t('tabs.ai'), calling: t('tabs.calling') };
  const perDay = days.map((d) => ({
    key: d,
    day: day(d),
    [names.whatsapp]: add(rows, (r) => r.day === d && whatsapp(r)).cost,
    [names.ai]: add(rows, (r) => r.day === d && ai(r)).cost,
    [names.calling]: add(rows, (r) => r.day === d && calling(r)).cost,
  }));
  // Replies, and all that was sent before the CRM kept costs.
  const unnamed = parts.whatsapp.cost - data.details.top.reduce((n, x) => n + x.cost, 0);
  const top = [
    ...data.details.top.map((x) => ({ key: `${x.source} ${x.name}`, name: x.name, note: t(`sources.${x.source}.one`), cost: x.cost })),
    ...(parts.ai.cost ? [{ key: 'ai', name: names.ai, note: t('allAiWork'), cost: parts.ai.cost }] : []),
    ...(parts.calling.cost ? [{ key: 'calling', name: names.calling, note: t('calling.minutes', { count: parts.calling.count }), cost: parts.calling.cost }] : []),
    ...(unnamed >= 0.01 ? [{ key: 'whatsapp', name: t('otherWhatsapp'), note: t('otherWhatsappText'), cost: unnamed }] : []),
  ].sort((a, b) => b.cost - a.cost);

  return (
    <div className="space-y-6">
      {limits.whatsapp_stopped ? <Hint>{t('stopped.whatsapp')}</Hint> : null}
      {limits.ai_stopped ? <Hint>{t('stopped.ai')}</Hint> : null}
      <AiBill monthly={data.monthly} />

      <div className={cn(CARD, 'grid gap-6 p-5 sm:grid-cols-2')}>
        <div>
          <p className="text-sm text-muted-foreground">{t(`spent.${period}`, { month })}</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{rupees(all.cost)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {change !== null && before
              ? t(change < 0 ? 'less' : 'more', { percent: Math.abs(change), from: day(before.from), to: day(before.to) })
              : t('range', { from: day(data.from), to: day(data.to) })}
          </p>
        </div>
        {period === 'week' ? (
          <div>
            <p className="text-sm text-muted-foreground">{t('average')}</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{rupees(all.cost / days.length)}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3 text-sm">
              <span>{limits.total ? t('ofLimit', { percent: Math.floor(percent), limit: wholeRupees(limits.total) }) : t('noLimit')}</span>
              <button type="button" onClick={onLimit} className={cn(LINK, 'shrink-0')}>{t(limits.total ? 'changeLimit' : 'setLimit')}</button>
            </div>
            {limits.total ? <Meter percent={percent} label={t('limit.title')} className={percent >= 100 ? 'bg-status-critical' : percent >= 75 ? 'bg-amber-500' : undefined} /> : null}
            {/* The first days say little about a month. */}
            {period === 'month' && days.length >= 3 && all.cost ? (
              <p className="text-xs text-muted-foreground">{t('pace', { month, amount: wholeRupees((all.cost / days.length) * inMonth) })}</p>
            ) : null}
          </div>
        )}
      </div>
      {all.unpriced ? (
        <div>
          <Unpriced count={parts.whatsapp.unpriced} part="whatsapp" />
          <Unpriced count={parts.ai.unpriced} part="ai" />
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        {([
          ['whatsapp', rupees(parts.whatsapp.cost), t('delivered', { count: parts.whatsapp.count })],
          ['ai', rupees(parts.ai.cost), t('replies', { count: add(rows, (r) => r.kind === 'auto_reply').count })],
          ['calling', rupees(parts.calling.cost), t('calling.minutes', { count: parts.calling.count })],
        ] as const).map(([part, value, note]) => (
          <button key={part} type="button" onClick={() => onPick(part)} className={cn(CARD, 'p-4 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring')}>
            <span className="flex items-center gap-2 text-sm">
              <span aria-hidden className={cn('size-2 rounded-full', part === 'whatsapp' ? 'bg-emerald-500' : part === 'ai' ? 'bg-violet-500' : 'bg-amber-500')} />
              {t(`tabs.${part}`)}
            </span>
            <span className="mt-1.5 block text-xl font-semibold tabular-nums">{value}</span>
            <span className="block text-xs text-muted-foreground">{note}</span>
          </button>
        ))}
      </div>

      {all.cost ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">{t('perDay')}</h3>
            <button type="button" className={LINK} onClick={() => setList(!list)}>{t(list ? 'asChart' : 'asList')}</button>
          </div>
          {list ? (
            <SpendTable
              head={[t('day'), names.whatsapp, names.ai, names.calling, t('total')]}
              lines={[...perDay].reverse().map((d) => {
                const each = [names.whatsapp, names.ai, names.calling].map((x) => Number(d[x]));
                return { key: d.key, name: d.day, cells: [...each, each.reduce((n, x) => n + x, 0)].map(rupees) };
              })}
            />
          ) : (
            <div className={cn(CARD, 'p-4')}>
              <BarChart data={perDay} index="day" categories={[names.whatsapp, names.ai, names.calling]} colors={['emerald', 'violet', 'amber']} type="stacked" valueFormatter={(n) => (n < 1 ? rupees(n) : wholeRupees(n))} yAxisWidth={64} className="h-64" />
            </div>
          )}
        </section>
      ) : null}

      {top.length ? (
        <Part title={t('topTitle')}>
          <SpendTable head={[t('name'), t('cost')]} lines={top.map((x) => ({ ...x, cells: [rupees(x.cost)] }))} />
        </Part>
      ) : null}

      <Part title={t('bill.title')} text={t('bill.text')}>
        <ul className={cn(CARD, 'divide-y divide-border text-sm')}>
          {([
            ['meta', 'https://business.facebook.com/billing_hub/accounts'],
            ...(data.ownKey ? [['ai', data.aiBill] as const] : []),
          ] as const).map(([who, href]) => (
            <li key={who} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
              <span>
                <span className="block font-medium">{t(`bill.${who}.name`)}</span>
                <span className="block text-xs text-muted-foreground">{t(`bill.${who}.text`)}</span>
              </span>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className={cn(LINK, 'inline-flex items-center gap-1')}>
                  {t(`bill.${who}.open`)}
                  <ArrowUpRight aria-hidden className="size-4" />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </Part>
      {data.whatsapp.syncedAt ? null : <p className="text-xs text-muted-foreground">{t('notChecked')}</p>}
    </div>
  );
}

/** What the client owes for AI: by month, calls and chatbot apart. */
function AiBill({ monthly }: { monthly: Spending['monthly'] }) {
  const t = useTranslations('Billing.bills');
  const format = useFormatter();
  const month = useMonth();
  const paid = useSearchParams().get('paid');
  const next = new Date(monthly.month);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return (
    <Part title={t('sectionTitle')} text={t('sectionText')}>
      {monthly.stopped ? <Hint>{t('stopped')}</Hint> : null}
      {paid ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{t('thanks')}</p> : null}
      <Figures
        items={[
          { label: t('soFar', { month: month(monthly.month) }), value: rupees(monthly.chatbot + monthly.calling), note: t('comes', { day: format.dateTime(next, { day: 'numeric', month: 'long', timeZone: 'UTC' }) }) },
          { label: t('chatbot'), value: rupees(monthly.chatbot) },
          { label: t('calling'), value: rupees(monthly.calling) },
        ]}
      />
      {monthly.bills.length ? <BillsTable bills={monthly.bills} pay={monthly.canPay ? { url: '/api/billing/pay', body: (bill) => ({ bill }) } : undefined} /> : null}
      {monthly.canPay || !monthly.bills.some((b) => !b.paid_at) ? null : <p className="text-xs text-muted-foreground">{t('askAgency')}</p>}
    </Part>
  );
}

function WhatsApp({ data, period }: { data: Spending; period: Period }) {
  const t = useTranslations('Billing');
  const format = useFormatter();
  const { rows } = data;
  const all = add(rows, whatsapp);
  const free = add(rows, (r) => whatsapp(r) && r.free).count;
  const freeReplies = add(rows, (r) => r.kind === 'service' && r.free).count;
  const lines = KINDS.map((kind) => ({
    kind,
    sum: add(rows, (r) => whatsapp(r) && r.kind === kind),
    free: add(rows, (r) => whatsapp(r) && r.kind === kind && r.free).count,
  })).filter((x) => x.sum.count);
  const n = (value: number) => format.number(value);

  return (
    <div className="space-y-6">
      {data.limits.whatsapp_stopped ? <Hint>{t('stopped.whatsapp')}</Hint> : null}
      <Figures
        items={[
          { label: t('spentLabel'), value: rupees(all.cost) },
          { label: t('deliveredLabel'), value: n(all.count) },
          { label: t('freeLabel'), value: n(free) },
          {
            label: t('checked.label'),
            value: data.whatsapp.syncedAt ? format.dateTime(new Date(data.whatsapp.syncedAt), { day: 'numeric', month: 'short' }) : t('checked.no'),
            note: t(data.whatsapp.syncedAt ? 'checked.yesText' : 'checked.noText'),
          },
        ]}
      />
      <Unpriced count={all.unpriced} part="whatsapp" />
      <Part title={t('byType')} text={t('byTypeText')}>
        <SpendTable
          head={[t('type'), t('deliveredLabel'), t('free'), t('charged'), t('priceEach'), t('cost')]}
          empty={t(data.whatsapp.connected ? 'emptyWhatsapp' : 'notConnected')}
          lines={lines.map(({ kind, sum, free }) => {
            const charged = sum.count - free;
            const priced = charged - sum.unpriced;
            return {
              key: kind,
              name: t(`kinds.${kind}.name`),
              note: t(`kinds.${kind}.text`),
              // What was really paid on average; Meta gives large senders a lower price.
              cells: [n(sum.count), n(free), n(charged), priced > 0 ? `₹${(sum.cost / priced).toFixed(4)}` : charged ? t('unknown') : t('free'), rupees(sum.cost)],
            };
          })}
          total={[t('total'), n(all.count), n(free), n(all.count - free), '', rupees(all.cost)]}
        />
      </Part>
      {period !== 'week' && freeReplies ? (
        <div className={cn(CARD, 'space-y-2 p-4')}>
          <div className="flex justify-between gap-3 text-sm">
            <h3 className="font-semibold">{t('freeReplies.title')}</h3>
            <span className="tabular-nums">{t('freeReplies.used', { used: n(freeReplies), of: n(FREE_REPLIES) })}</span>
          </div>
          <Meter percent={(freeReplies / FREE_REPLIES) * 100} label={t('freeReplies.title')} className="bg-emerald-500" />
          <p className="text-xs text-muted-foreground">{t('freeReplies.text', { price: `₹${INDIA_RATE.service}` })}</p>
        </div>
      ) : null}
      <Part title={t('bySource')} text={t('bySourceText')}>
        <SpendTable
          head={[t('sentFrom'), t('charged'), t('cost')]}
          empty={t('emptySources')}
          lines={data.details.sources.map((s) => ({ key: s.source, name: t(`sources.${s.source}.many`), cells: [n(s.charged), rupees(s.cost)] }))}
        />
      </Part>
    </div>
  );
}

/** By the agency's own model names and prices. */
function Calling({ data }: { data: Spending }) {
  const t = useTranslations('Billing');
  const format = useFormatter();
  const all = add(data.rows, calling);
  const n = (value: number) => format.number(value);
  const names = [...new Set(data.rows.filter(calling).map((r) => r.kind))];
  return (
    <div className="space-y-6">
      <Figures items={[{ label: t('spentLabel'), value: rupees(all.cost) }, { label: t('calling.minutesLabel'), value: n(all.count) }]} />
      <Part title={t('byModel')} text={t('calling.text')}>
        <SpendTable
          head={[t('model'), t('calling.minutesLabel'), t('calling.aMinute'), t('cost')]}
          empty={t('calling.empty')}
          lines={names
            .map((name) => ({ name, sum: add(data.rows, (r) => calling(r) && r.kind === name) }))
            .sort((a, b) => b.sum.cost - a.sum.cost)
            .map(({ name, sum }) => ({ key: name, name, cells: [n(sum.count), sum.count ? rupees(sum.cost / sum.count) : '–', rupees(sum.cost)] }))}
          total={[t('total'), n(all.count), '', rupees(all.cost)]}
        />
      </Part>
    </div>
  );
}

function Chatbot({ data }: { data: Spending }) {
  const t = useTranslations('Billing');
  const tModes = useTranslations('Agents.usage.modes');
  const format = useFormatter();
  const all = add(data.rows, ai);
  const replies = add(data.rows, (r) => r.kind === 'auto_reply');
  const { chats, models, jobs } = data.details;
  const tokens = (mode: string) => jobs.find((j) => j.mode === mode)?.tokens;
  const n = (value: number) => format.number(value);
  const each = (cost: number, count: number) => (count ? rupees(cost / count) : '–');

  return (
    <div className="space-y-6">
      {data.limits.ai_stopped ? <Hint>{t('stopped.ai')}</Hint> : null}
      <Figures
        items={[
          { label: t('spentLabel'), value: rupees(all.cost) },
          { label: t('repliesLabel'), value: n(replies.count) },
          { label: t('oneReply'), value: each(replies.cost, replies.count - replies.unpriced) },
          { label: t('oneChat'), value: each(replies.cost, chats) },
        ]}
      />
      <Unpriced count={all.unpriced} part="ai" />
      <Part title={t('byJob')} text={t('byJobText')}>
        <SpendTable
          head={[t('job'), t('timesUsed'), ...(jobs.length ? [t('tokens')] : []), t('costEach'), t('cost')]}
          empty={t('emptyAi')}
          lines={AI_USAGE_MODES.map((mode) => ({ mode, sum: add(data.rows, (r) => ai(r) && r.kind === mode) }))
            .filter((x) => x.sum.count)
            .sort((a, b) => b.sum.cost - a.sum.cost)
            .map(({ mode, sum }) => ({
              key: mode,
              name: tModes(`${mode}.name`),
              note: tModes(`${mode}.text`),
              cells: [n(sum.count), ...(jobs.length ? [n(tokens(mode) ?? 0)] : []), each(sum.cost, sum.count - sum.unpriced), rupees(sum.cost)],
            }))}
          total={[t('total'), n(all.count), ...(jobs.length ? [n(jobs.reduce((sum, j) => sum + j.tokens, 0))] : []), '', rupees(all.cost)]}
        />
      </Part>
      {models.length ? (
        <Part title={t('byModel')}>
          <SpendTable
            head={[t('model'), t('readTokens'), t('wroteTokens'), t('cost')]}
            lines={models.map((m) => ({
              key: m.model,
              name: m.model,
              note: t(m.cost === null ? 'howUnknown' : m.billed ? 'howBilled' : m.told ? 'howTold' : 'howListed'),
              cells: [n(m.read), n(m.tokens - m.read), m.cost === null ? t('unknown') : rupees(m.cost)],
            }))}
          />
        </Part>
      ) : null}
    </div>
  );
}
