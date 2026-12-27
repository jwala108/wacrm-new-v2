import type { ReactNode } from 'react';

import { csvLine } from '@/lib/contacts/export-csv';
import { cn } from '@/lib/utils';

export const CARD = 'rounded-xl border border-border bg-card';

/** The headline figures of a page, side by side. */
export function Figures({ items }: { items: { label: string; value: ReactNode; note?: string }[] }) {
  return (
    <dl className={cn(CARD, 'grid grid-cols-2 gap-4 p-4 sm:p-5 lg:grid-cols-4')}>
      {items.map((x) => (
        <div key={x.label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{x.label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{x.value}</dd>
          {x.note ? <dd className="text-xs text-muted-foreground">{x.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export function Part({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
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

export interface Line {
  key: string;
  name: ReactNode;
  note?: string;
  cells: ReactNode[];
}

/** Name on the left, figures on the right; the last column is the money. */
export function SpendTable({ head, lines, total, empty }: { head: string[]; lines: Line[]; total?: ReactNode[]; empty?: string }) {
  if (!lines.length) return <p className={cn(CARD, 'px-4 py-6 text-center text-sm text-muted-foreground')}>{empty}</p>;
  const cell = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap last:pr-4';
  return (
    <div className={cn(CARD, 'max-h-[32rem] overflow-auto')} role="region" aria-label={head[0]} tabIndex={0}>
      <table className={cn('w-full text-sm', head.length > 3 && 'min-w-140')}>
        <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
          <tr>
            {head.map((label, i) => (
              <th key={label} scope="col" className={cn('px-3 py-2.5 font-medium', i ? 'text-right last:pr-4' : 'pl-4 text-left')}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {lines.map((line) => (
            <tr key={line.key}>
              <th scope="row" className="px-3 py-2.5 pl-4 text-left font-normal">
                <span className="block font-medium wrap-break-word">{line.name}</span>
                {line.note ? <span className="block text-xs text-muted-foreground">{line.note}</span> : null}
              </th>
              {line.cells.map((value, i) => <td key={i} className={cell}>{value}</td>)}
            </tr>
          ))}
        </tbody>
        {total ? (
          <tfoot className="border-t border-border font-semibold">
            <tr>{total.map((value, i) => (i ? <td key={i} className={cell}>{value}</td> : <th key={i} scope="row" className="px-3 py-2.5 pl-4 text-left">{value}</th>))}</tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

export function Meter({ percent, label, className }: { percent: number; label: string; className?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(percent))} className="h-2 overflow-hidden rounded-full bg-muted">
      <div className={cn('h-full rounded-full bg-primary', className)} style={{ width: `${Math.min(100, percent)}%` }} />
    </div>
  );
}

export function downloadCsv(name: string, lines: string[][]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\ufeff', ...lines.map(csvLine)], { type: 'text/csv;charset=utf-8' }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
