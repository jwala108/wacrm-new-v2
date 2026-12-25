import { describe, expect, it } from 'vitest';

import { stageFor } from './closed-reason';

const stage = (name: string, kind: 'open' | 'closed', meta_event: 'Purchase' | null = null) => ({ name, kind, meta_event });

describe('stageFor', () => {
  const stages = [stage('Lost enquiry', 'open'), stage('Converted', 'closed', 'Purchase'), stage('Lost', 'closed'), stage('Junk', 'closed')];

  it('takes the closed stage that fits the reason, never a sale or an open one', () => {
    expect(stageFor('wrong_number', stages)?.name).toBe('Junk');
    expect(stageFor('not_interested', stages)).toEqual(stage('Lost', 'closed'));
  });

  it('falls back to the first closed stage, and to none', () => {
    expect(stageFor('wrong_number', stages.slice(0, 3))?.name).toBe('Lost');
    expect(stageFor('wrong_number', stages.slice(0, 2))).toBeNull();
  });
});
