'use client';

import { useRef, useState } from 'react';
import { Check, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useLoad } from '@/components/agency/use-load';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { STORE } from './parts';
import { sendDocument } from './shrink';

interface Asked {
  business: string;
  number: number;
  agreed: boolean;
  days: number;
  documents: { id: string; name: string; status: 'missing' | 'received' | 'ok' | 'again'; reason: string | null }[];
}

/** Where a customer sends documents. It shows what is missing, never what was sent. */
export function UploadPage({ token }: { token: string }) {
  const t = useTranslations('Store.upload');
  const url = `${STORE}/upload/${encodeURIComponent(token)}`;
  const { data, failed, load } = useLoad<Asked>(url);
  const [yes, setYes] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef('');

  const agree = async () => {
    setBusy('agree');
    const res = await fetch(url, { method: 'POST' }).catch(() => null);
    if (res?.ok) await load();
    else setProblem({ id: 'agree', text: t('failed') });
    setBusy(null);
  };
  const send = async (file: File | undefined) => {
    if (!file) return;
    const id = target.current;
    setBusy(id);
    setProblem(null);
    const wrong = await sendDocument(`${url}?document=${id}&`, file);
    if (wrong !== null) setProblem({ id, text: wrong || t('failed') });
    await load();
    setBusy(null);
  };

  const left = data?.documents.filter((d) => d.status === 'missing' || d.status === 'again').length ?? 0;
  return (
    <main className="mx-auto min-h-dvh max-w-lg px-4 py-8 sm:py-14">
      {!data ? failed ? (
        <div className="space-y-2 rounded-xl border border-border bg-card p-6">
          <h1 className="text-lg font-semibold">{t('overTitle')}</h1>
          <p className="text-muted-foreground">{t('overText')}</p>
          <Button variant="outline" onClick={() => void load()}>{t('retry')}</Button>
        </div>
      ) : <Loader2 className="mx-auto my-16 size-6 animate-spin text-muted-foreground" /> : (
        <div className="space-y-6">
          <header>
            <p className="font-medium text-muted-foreground">{data.business}</p>
            <h1 className="mt-1 text-2xl font-semibold">{t('title', { number: data.number })}</h1>
          </header>
          {!data.agreed ? (
            <section className="space-y-4 rounded-xl border border-border bg-card p-5">
              <h2 className="flex items-center gap-2 font-semibold"><ShieldCheck aria-hidden className="size-5 text-primary" />{t('beforeTitle')}</h2>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                <li>{t('why', { business: data.business, number: data.number })}</li>
                <li>{t('locked')}</li>
                <li>{data.days > 0 ? t('deleted', { days: data.days }) : t('deletedAtOnce')}</li>
                <li>{t('masked')}</li>
                <li>{t('takeBack', { business: data.business })}</li>
              </ul>
              <p className="text-sm font-medium">{t('list', { documents: data.documents.map((d) => d.name).join(', ') })}</p>
              <label className="flex items-start gap-3 text-sm"><Checkbox className="mt-0.5" checked={yes} onCheckedChange={(on) => setYes(on === true)} /><span>{t('agree', { business: data.business })}</span></label>
              {problem?.id === 'agree' ? <p role="alert" className="text-sm text-status-critical">{problem.text}</p> : null}
              <Button size="lg" className="w-full" disabled={!yes || busy !== null} onClick={() => void agree()}>{busy ? <Loader2 className="animate-spin" /> : null}{t('continue')}</Button>
            </section>
          ) : (
            <>
              <p role="status" className="text-muted-foreground">{left === 0 ? t('allIn', { business: data.business }) : t('left', { count: left })}</p>
              <input ref={input} type="file" aria-label={t('choose')} accept="image/*,application/pdf" className="hidden" onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ''; }} />
              <ul className="space-y-3">
                {data.documents.map((d) => {
                  const wanted = d.status === 'missing' || d.status === 'again';
                  return (
                    <li key={d.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
                      <div className="flex items-center gap-3">
                        <span className="min-w-0 flex-1 font-medium">{d.name}</span>
                        {wanted ? null : <span className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300"><Check aria-hidden className="size-4" />{t(d.status === 'ok' ? 'ok' : 'received')}</span>}
                      </div>
                      {d.status === 'again' ? <p className="text-sm text-amber-700 dark:text-amber-300">{d.reason ? t('againBecause', { reason: d.reason }) : t('again')}</p> : null}
                      {d.status === 'ok' ? null : (
                        <Button variant={wanted ? 'default' : 'outline'} size={wanted ? 'lg' : 'default'} className={wanted ? 'w-full' : ''} disabled={busy !== null} aria-label={t('sendNamed', { name: d.name })} onClick={() => { target.current = d.id; input.current?.click(); }}>
                          {busy === d.id ? <Loader2 className="animate-spin" /> : <Upload />}{t(busy === d.id ? 'sending' : wanted ? 'send' : 'sendMore')}
                        </Button>
                      )}
                      {problem?.id === d.id ? <p role="alert" className="text-sm text-status-critical">{problem.text}</p> : null}
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted-foreground">{t('kinds')}</p>
            </>
          )}
        </div>
      )}
    </main>
  );
}
