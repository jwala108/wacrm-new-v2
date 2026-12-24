import { useTranslations } from 'next-intl';

import type { TeamMember } from './types';

/** What a member has open now. */
export function MemberStats({ member }: { member: TeamMember }) {
  const t = useTranslations('Team.stats');
  return (
    <div className="flex gap-2">
      {(['leads', 'chats', 'tasks'] as const).map((key) => (
        <div key={key} className="flex-1 rounded-xl bg-muted px-3 py-2.5">
          <strong className="block text-xl font-semibold tabular-nums text-foreground">{member[key] ?? 0}</strong>
          <span className="text-xs text-muted-foreground">{t(key, { count: member[key] ?? 0 })}</span>
        </div>
      ))}
    </div>
  );
}
