'use client';

import { useTranslations } from 'next-intl';

import { Pill } from '@/components/drip/parts';
import type { CallRow } from '@/lib/calling/calls';

export function CallStatusPill({ status }: { status: CallRow['status'] }) {
  const t = useTranslations('Calling.status');
  return <Pill tone={status === 'connected' ? 'good' : status === 'calling' ? 'plain' : 'todo'}>{t(status)}</Pill>;
}

/** What came of one call: summary, recording, and every word on demand. */
export function CallDetails({ call }: { call: CallRow }) {
  const t = useTranslations('Calling');
  return (
    <div className="space-y-2 text-sm">
      {call.summary ? <p className="wrap-break-word">{call.summary}</p> : null}
      {call.recorded ? <audio controls preload="none" src={`/api/calling/recording?call=${call.id}`} aria-label={t('recording')} className="h-9 w-full max-w-md" /> : null}
      {call.transcript ? (
        <details>
          <summary className="cursor-pointer text-[13px] text-muted-foreground hover:text-primary">{t('transcript')}</summary>
          <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto text-[13px]">
            {call.transcript.map((turn, i) => (
              <li key={i}><span className="font-medium">{t(`who.${turn.who}`)}:</span> {turn.text}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
