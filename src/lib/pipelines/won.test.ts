import { describe, expect, it } from 'vitest';

import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import pt from '../../../messages/pt.json';
import { isWonStage } from './won';

describe('isWonStage', () => {
  it('knows the seeded last stage in every language, and only that one', () => {
    for (const { Pipelines } of [en, es, ko, pt]) {
      const names = Object.entries(Pipelines.page.defaultStages);
      expect(names.filter(([, name]) => isWonStage({ name })).map(([key]) => key)).toEqual(['won']);
    }
  });

  it('knows a renamed one and not a word that only looks like it', () => {
    expect(isWonStage({ name: 'Closed Won' })).toBe(true);
    for (const name of ['Lost', 'Wonder', 'Not wonderful', '']) expect(isWonStage({ name })).toBe(false);
    expect(isWonStage(undefined)).toBe(false);
  });
});
