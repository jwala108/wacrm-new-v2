'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { parseISO } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';

import { Skeleton } from '@/components/dashboard/skeleton';
import { BarChart } from '@/components/tremor/bar-chart';
import { Button } from '@/components/ui/button';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import { useView } from '@/hooks/use-view';
import { AI_USAGE_MODES, type AiUsageMode } from '@/lib/ai/usage-modes';
import { formatCompactNumber } from '@/lib/currency';

import { api } from './setup/shared';

interface Count {
  calls: number;
  tokens: number;
}

interface UsageResponse {
  window_days: number;
  truncated: boolean;
  totals: { calls: number; prompt_tokens: number; completion_tokens: number; total_tokens: number };
  by_mode: Record<AiUsageMode, Count>;
  by_model: (Count & { model: string; provider: string })[];
  daily: (Count & { date: string; by_mode: Record<AiUsageMode, number> })[];
}

const WINDOWS = ['7', '30', '90'] as const;
/** Before this day, Lead score and Customer dates were counted as Lead Qualifier. */
const COUNTED_APART = '2026-12-26';
const CARD = 'rounded-xl border border-border bg-card';
const NUMBER = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap';

/** What the account's own AI key was spent on. Owner and admins only, like the API. */
export function AiUsage() {
  const t = useTranslations('Agents.usage');
  const { accountId } = useAuth();
  const { closed } = useView();
  const [days, setDays] = useState<(typeof WINDOWS)[number]>('30');
  const [data, setData] = useState<UsageResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    setFailed(false);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return api<UsageResponse>(`/api/ai/usage?${new URLSearchParams({ days, tz })}`);
  }, [days]);

  useEffect(() => {
    if (!accountId) return;
    let gone = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().then(
      (answer) => !gone && setData(answer),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [accountId, load]);

  return (
    <div className="space-y-5">
      <Segments
        label={t('period')}
        value={days}
        onPick={setDays}
        options={WINDOWS.map((value) => ({ value, label: t('window', { days: value }) }))}
        className="max-w-md"
      />
      {closed.has('settings.billing') ? null : (
        <Link href="/settings?tab=billing&view=ai" className="inline-block text-sm font-medium text-primary hover:underline">{t('costLink')}</Link>
      )}
      {failed ? (
        <div className={`${CARD} flex flex-col items-center gap-3 px-4 py-10 text-sm text-muted-foreground`}>
          {t('loadFailed')}
          <Button variant="outline" onClick={() => void load().then(setData, () => setFailed(true))}>{t('retry')}</Button>
        </div>
      ) : !data ? (
        <Skeleton className="h-80 w-full rounded-xl" />
      ) : data.totals.calls === 0 ? (
        <div className={`${CARD} px-4 py-10 text-center text-sm`}>
          <p className="font-semibold">{t('empty', { days: data.window_days })}</p>
          <p className="mt-1 text-muted-foreground">{t('emptyHint')}</p>
        </div>
      ) : (
        <Report data={data} />
      )}
    </div>
  );
}

function Report({ data }: { data: UsageResponse }) {
  const t = useTranslations('Agents.usage');
  const locale = useLocale();
  const number = (n: number) => Math.round(n).toLocaleString(locale);
  const day = (date: string) => parseISO(date).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const { totals } = data;
  const share = (tokens: number) => {
    const percent = totals.total_tokens ? (tokens / totals.total_tokens) * 100 : 0;
    return percent > 0 && percent < 1 ? t('underOne') : `${Math.round(percent)}%`;
  };
  const used = AI_USAGE_MODES.map((mode) => ({ mode, ...data.by_mode[mode] })).sort((a, b) => b.tokens - a.tokens);
  const highest = data.daily.reduce((a, b) => (b.tokens > a.tokens ? b : a));
  const tokens = t('tokens');

  return (
    <>
      <dl className={`${CARD} grid grid-cols-2 gap-4 p-4 sm:p-5 lg:grid-cols-4`}>
        {[
          [t('totalTokens'), number(totals.total_tokens)],
          [t('timesUsed'), number(totals.calls)],
          [t('perDay'), number(totals.total_tokens / data.window_days)],
          [t('highestDay'), number(highest.tokens), day(highest.date)],
        ].map(([label, value, note]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {value}
              {note ? <span className="ml-2 text-xs font-normal text-muted-foreground">{note}</span> : null}
            </dd>
          </div>
        ))}
      </dl>

      <Part title={t('where')} text={t('most', { name: t(`modes.${used[0].mode}.name`), share: share(used[0].tokens) })}>
        <div className={`${CARD} overflow-x-auto`}>
          <table className="w-full min-w-160 text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 text-left font-medium">{t('usedFor')}</th>
                {[tokens, t('share'), t('timesUsed'), t('eachTime')].map((label) => (
                  <th key={label} scope="col" className="px-3 py-2.5 text-right font-medium">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {used.map((row) => (
                <tr key={row.mode}>
                  <th scope="row" className="px-4 py-2.5 text-left font-normal">
                    <span className="block font-semibold">{t(`modes.${row.mode}.name`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`modes.${row.mode}.text`)}</span>
                    <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-muted">
                      <span className="block h-1 rounded-full bg-primary" style={{ width: `${used[0].tokens ? (row.tokens / used[0].tokens) * 100 : 0}%` }} />
                    </span>
                  </th>
                  <td className={`${NUMBER} font-semibold`}>{number(row.tokens)}</td>
                  <td className={NUMBER}>{share(row.tokens)}</td>
                  <td className={NUMBER}>{number(row.calls)}</td>
                  <td className={NUMBER}>{row.calls ? number(row.tokens / row.calls) : '0'}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <th scope="row" className="px-4 py-2.5 text-left">{t('total')}</th>
                <td className={NUMBER}>{number(totals.total_tokens)}</td>
                <td className={NUMBER}>100%</td>
                <td className={NUMBER}>{number(totals.calls)}</td>
                <td className={NUMBER}>{number(totals.total_tokens / totals.calls)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {data.daily[0].date < COUNTED_APART ? <p className="text-xs text-muted-foreground">{t('countedTogether')}</p> : null}
      </Part>

      <Part title={t('tokensPerDay')}>
        <div className={`${CARD} space-y-4 p-4`}>
          <BarChart
            data={data.daily.map((d) => ({ day: day(d.date), [tokens]: d.tokens }))}
            index="day"
            categories={[tokens]}
            colors={['violet']}
            valueFormatter={formatCompactNumber}
            showLegend={false}
            yAxisWidth={48}
            className="h-[200px]"
          />
          <details>
            <summary className="w-fit cursor-pointer text-sm font-semibold">{t('everyDay')}</summary>
            <div role="region" aria-label={t('everyDay')} tabIndex={0} className="mt-3 max-h-80 overflow-auto rounded-lg border border-border">
              <table className="w-full min-w-200 text-sm">
                <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-medium">{t('day')}</th>
                    {AI_USAGE_MODES.map((mode) => <th key={mode} scope="col" className="px-3 py-2 text-right font-medium">{t(`modes.${mode}.name`)}</th>)}
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {[...data.daily].reverse().map((d) => (
                    <tr key={d.date}>
                      <th scope="row" className="px-3 py-2 text-left font-normal whitespace-nowrap">{day(d.date)}</th>
                      {AI_USAGE_MODES.map((mode) => <td key={mode} className={NUMBER}>{number(d.by_mode[mode])}</td>)}
                      <td className={`${NUMBER} font-semibold`}>{number(d.tokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      </Part>

      <Part title={t('readAndWrote')}>
        <Lines
          lines={[
            [t('read'), t('readText'), t('tokensShare', { tokens: number(totals.prompt_tokens), share: share(totals.prompt_tokens) })],
            // What the model thought is only in the total.
            [t('wrote'), t('wroteText'), t('tokensShare', { tokens: number(totals.total_tokens - totals.prompt_tokens), share: share(totals.total_tokens - totals.prompt_tokens) })],
          ]}
        />
      </Part>

      <Part title={t('byModel')}>
        <Lines lines={data.by_model.map((m) => [m.model, m.provider, t('modelCalls', { tokens: number(m.tokens), count: m.calls })])} />
      </Part>

      {data.truncated ? <p className="text-xs text-muted-foreground">{t('partialWindow')}</p> : null}
    </>
  );
}

function Part({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {text ? <p className="text-xs text-muted-foreground">{text}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Lines({ lines }: { lines: string[][] }) {
  return (
    <ul className={`${CARD} divide-y divide-border text-sm`}>
      {lines.map(([name, text, value]) => (
        <li key={name + text} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
          <span className="min-w-0 flex-[1_1_14rem]">
            <span className="block font-semibold wrap-break-word">{name}</span>
            <span className="block text-xs text-muted-foreground">{text}</span>
          </span>
          <span className="tabular-nums">{value}</span>
        </li>
      ))}
    </ul>
  );
}
