'use client';

import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { useAgencyAccess } from '@/components/agency/agency-context';
import { PageHead, Waiting } from '@/components/agency/page-parts';
import { postJson } from '@/components/agency/post-json';
import { useLoad } from '@/components/agency/use-load';
import { Pick, Pill } from '@/components/drip/parts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Segments } from '@/components/ui/segments';
import { useAuth } from '@/hooks/use-auth';
import type { AgencyRole } from '@/lib/admin/platform-admin';

interface Person { userId: string; name: string; email: string }
interface Member extends Person { role: AgencyRole; accounts: string[] }
interface Team { members: Member[]; people: Person[]; clients: { accountId: string; name: string }[] }

/** Who works in the agency, and which clients each may open. */
export default function AgencyTeamPage() {
  const t = useTranslations('Agency.team');
  const { agency } = useAgencyAccess();
  const { user } = useAuth();
  const { data, failed, load } = useLoad<Team>('/api/admin/team');
  const [editing, setEditing] = useState<Member | 'new' | null>(null);
  if (!data) return <Waiting failed={failed} onRetry={load} />;

  const mayChange = (m: Member) =>
    m.role !== 'owner' && m.userId !== user?.id && (agency?.role === 'owner' || m.role === 'staff');

  return (
    <div className="space-y-5">
      <PageHead title={t('title')} text={t('text')}>
        <Button type="button" className="min-h-10" disabled={!data.people.length} onClick={() => setEditing('new')}>
          <Plus /> {t('add')}
        </Button>
      </PageHead>
      {!data.people.length && <p className="text-sm text-muted-foreground">{t('nobody')}</p>}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {data.members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
            <div className="min-w-0 flex-[1_1_12rem]">
              <p className="truncate font-medium text-foreground">{m.name}</p>
              <p className="truncate text-xs text-muted-foreground">{m.email}</p>
            </div>
            <span className="text-sm text-muted-foreground">
              {m.role === 'staff' ? t('someClients', { count: m.accounts.length }) : t('allClients')}
            </span>
            <Pill>{t(`roles.${m.role}`)}</Pill>
            {mayChange(m) && (
              <Button type="button" variant="outline" className="min-h-10 lg:min-h-8" onClick={() => setEditing(m)}>{t('change')}</Button>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <MemberDialog
          team={data}
          member={editing === 'new' ? null : editing}
          mayMakeAdmin={agency?.role === 'owner'}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

function MemberDialog({ team, member, mayMakeAdmin, onClose, onSaved }: {
  team: Team;
  member: Member | null;
  mayMakeAdmin: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('Agency.team');
  const tAgency = useTranslations('Agency');
  const [userId, setUserId] = useState(member?.userId ?? team.people[0].userId);
  const [role, setRole] = useState<'staff' | 'admin'>(member?.role === 'admin' ? 'admin' : 'staff');
  const [accounts, setAccounts] = useState(member?.accounts ?? []);
  const [busy, setBusy] = useState(false);

  const save = async (next: 'staff' | 'admin' | null) => {
    setBusy(true);
    const { ok, data } = await postJson('/api/admin/team', { userId, role: next, accounts }, 'PUT').catch(() => ({ ok: false, data: {} as { error?: string } }));
    setBusy(false);
    if (!ok) return void toast.error(data.error ?? tAgency('actionFailed'));
    toast.success(t(next ? 'saved' : 'removed'));
    onClose();
    await onSaved();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{member ? member.name : t('add')}</DialogTitle>
          <DialogDescription>{t('fromTeam')}</DialogDescription>
        </DialogHeader>
        {!member && (
          <div className="space-y-2">
            <Label htmlFor="agency-person">{t('person')}</Label>
            <Pick id="agency-person" className="h-10 w-full" value={userId} onChange={(e) => setUserId(e.target.value)}>
              {team.people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </Pick>
          </div>
        )}
        {mayMakeAdmin && (
          <Segments
            label={t('role')} value={role} onPick={setRole} disabled={busy}
            options={(['staff', 'admin'] as const).map((value) => ({ value, label: t(`roles.${value}`) }))}
          />
        )}
        <p className="text-sm text-muted-foreground">{t(`does.${role}`)}</p>
        {role === 'staff' && (
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-medium">{t('clients')}</legend>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
              {team.clients.length === 0 && <p className="p-3 text-sm text-muted-foreground">{tAgency('empty')}</p>}
              {team.clients.map((c) => (
                <label key={c.accountId} className="flex min-h-10 cursor-pointer items-center gap-3 px-3 text-sm hover:bg-muted/50">
                  <Checkbox
                    checked={accounts.includes(c.accountId)}
                    onCheckedChange={(on) => setAccounts((now) => (on ? [...now, c.accountId] : now.filter((id) => id !== c.accountId)))}
                  />
                  <span className="truncate">{c.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <DialogFooter>
          {member && <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={busy} onClick={() => void save(null)}>{t('remove')}</Button>}
          <Button type="button" disabled={busy} onClick={() => void save(role)}>
            {busy && <Loader2 className="animate-spin" />}
            {tAgency('setup.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
