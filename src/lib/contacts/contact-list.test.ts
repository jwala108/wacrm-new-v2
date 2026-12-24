import { describe, expect, it } from 'vitest';

import { shortNames, type Member } from '@/hooks/use-members';
import type { LeadStage } from '@/types';
import { stuckFor } from './contact-list';

const now = Date.parse('2026-12-24T12:00:00Z');
const open = { kind: 'open', meta_event: null } as LeadStage;
const since = (days: number) => ({
  created_at: '2026-01-01T00:00:00Z',
  lead_stage_changed_at: new Date(now - days * 86_400_000).toISOString(),
});

describe('stuckFor', () => {
  it('speaks up after 14 days in an open stage only', () => {
    expect(stuckFor(since(13), open, now, 'en')).toBeNull();
    expect(stuckFor(since(22), open, now, 'en')).toBe('22d');
    expect(stuckFor(since(22), { ...open, kind: 'closed' }, now, 'en')).toBeNull();
    expect(stuckFor(since(22), { ...open, meta_event: 'Purchase' }, now, 'en')).toBeNull();
  });
});

describe('shortNames', () => {
  it('adds only as much of the surname as tells people apart', () => {
    const names = (...full: string[]) => [
      ...shortNames(full.map((full_name, i) => ({ user_id: String(i), full_name }) as Member)).values(),
    ];
    expect(names('Ravi Kumar', 'Ravi Singh', 'Abhi Jha')).toEqual(['Ravi K.', 'Ravi S.', 'Abhi']);
    expect(names('Ravi Kumar', 'Ravi Kapoor', 'Ravi')).toEqual(['Ravi Kumar', 'Ravi Kapoor', 'Ravi']);
  });
});
