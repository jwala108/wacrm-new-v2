import { describe, expect, it } from 'vitest';

import { choiceColumns, kindsOf, platformOf, stageChoice, type AdEvent } from './ad-events';
import type { LeadStage } from '@/types';

const stage = (columns: Partial<LeadStage>) => ({ meta_event: null, meta_event_enabled: true, ...columns }) as LeadStage;

describe('what a stage sends', () => {
  it('reads back what was chosen, for every kind of lead', () => {
    for (const [kind, value] of [['ctwa', 'Purchase'], ['form', 'DemoBooked'], ['web', 'Lead'], ['google', 'some-id']] as const) {
      expect(stageChoice(stage(choiceColumns(kind, value)), kind)).toBe(value);
      expect(stageChoice(stage(choiceColumns(kind, '')), kind)).toBe('');
    }
  });

  it('keeps Purchase as the mark of a customer when nothing is sent', () => {
    const won = stage({ meta_event: 'Purchase', ...choiceColumns('ctwa', '') });
    expect(won.meta_event).toBe('Purchase');
    expect(stageChoice(won, 'ctwa')).toBe('');
  });

  it('offers own names for forms and websites only', () => {
    const event = (name: string, platform: AdEvent['platform'] = 'meta') => ({ name, platform }) as AdEvent;
    expect(kindsOf(event('DemoBooked'))).toEqual(['form', 'web']);
    expect(kindsOf(event('Purchase'))).toEqual(['ctwa', 'form', 'web']);
    expect(kindsOf(event('123', 'google'))).toEqual(['google']);
  });

  it('names the company by the click', () => {
    expect(platformOf('gclid:abc')).toBe('google');
    expect(platformOf('lead:123')).toBe('meta');
    expect(platformOf(null)).toBeNull();
  });
});
