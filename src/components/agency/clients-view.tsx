'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import type { AdminClientRow } from '@/lib/admin/clients';
import { cn } from '@/lib/utils';

import { ClientsTable } from './clients-table';

/** True when the search fits the name, the email or the mobile, however it is spaced. */
export function matchesSearch(find: string, name: string, email: string, phone: string | null): boolean {
  const text = find.trim().toLowerCase();
  const digits = text.replace(/[\s+()-]/g, '');
  return `${name} ${email}`.toLowerCase().includes(text)
    || (/^\d+$/.test(digits) && (phone ?? '').replace(/\D/g, '').includes(digits));
}

export function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations('Agency');
  return (
    <div className="relative max-w-sm">
      <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="h-10 pl-9" />
    </div>
  );
}

/** The numbers, the search and the list. */
export function ClientsView({ clients, ...table }: { clients: AdminClientRow[] } & Omit<React.ComponentProps<typeof ClientsTable>, 'clients'>) {
  const t = useTranslations('Agency');
  const [search, setSearch] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const problems = clients.filter((c) => !c.isYou && c.problems.length > 0);
  const shown = (onlyProblems ? problems : clients).filter((c) => matchesSearch(search, c.name, c.ownerEmail, c.phone));
  const sum = (key: 'newLeads' | 'waiting') => clients.reduce((n, c) => n + c[key], 0);

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('tiles.clients')} value={clients.length} />
        <Tile label={t('tiles.newLeads')} value={sum('newLeads')} />
        <Tile label={t('tiles.waiting')} value={sum('waiting')} />
        <button
          type="button"
          aria-pressed={onlyProblems}
          disabled={problems.length === 0 && !onlyProblems}
          onClick={() => setOnlyProblems((v) => !v)}
          className={cn(
            'rounded-xl border bg-card p-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            onlyProblems ? 'border-primary' : 'border-border enabled:hover:border-primary/50',
          )}
        >
          <span className="block text-sm text-muted-foreground">{t('tiles.problems')}</span>
          <span className={cn('mt-1 block text-2xl font-semibold tabular-nums', problems.length > 0 && 'text-status-critical')}>
            {problems.length}
          </span>
        </button>
      </dl>
      <SearchBox value={search} onChange={setSearch} />
      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t(clients.length ? 'noneFound' : 'empty')}</p>
      ) : (
        <ClientsTable clients={shown} {...table} />
      )}
    </>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
