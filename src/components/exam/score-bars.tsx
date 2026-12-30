import { Box } from '@/components/agents/setup/shared';
import { cn } from '@/lib/utils';

/** Bars that fit on a phone. */
const SHOWN = 10;

/** The last scores, 0 to 1, given newest first and drawn oldest first. Lab uses it too. */
export function ScoreBars({ title, bars, line }: { title: string; bars: { key: string; label: string; score: number; text: string; good: boolean }[]; line?: { at: number; text: string } }) {
  if (bars.length < 2) return null;
  const shown = bars.slice(0, SHOWN).reverse();
  return (
    <Box className="space-y-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div role="img" aria-label={shown.map((x) => `${x.label}: ${x.text}`).join('; ')} className="relative flex h-40 items-end gap-2 border-b border-border sm:gap-4">
        {line ? (
          <div className="absolute inset-x-0 border-t border-dashed border-foreground/50" style={{ bottom: `${line.at * 100}%` }}>
            <span className="absolute right-0 -top-5 bg-card pl-1 text-xs text-muted-foreground">{line.text}</span>
          </div>
        ) : null}
        {shown.map((x) => (
          <div key={x.key} className={cn('relative w-full max-w-14 rounded-t-md', x.good ? 'bg-emerald-500' : 'bg-amber-500')} style={{ height: `${Math.max(x.score * 100, 2)}%` }}>
            <span className={cn('absolute inset-x-0 text-center text-xs font-semibold', x.score > 0.2 ? 'top-1 text-black' : '-top-5')}>{x.text}</span>
          </div>
        ))}
      </div>
    </Box>
  );
}
