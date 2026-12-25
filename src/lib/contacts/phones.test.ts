import { describe, expect, it } from 'vitest';

import { phonesProblem, type PhoneNumber } from './phones';

const n = (phone: string): PhoneNumber => ({ phone, label: null });

describe('phonesProblem', () => {
  it('leaves an old number without "+" alone, but not a new one', () => {
    expect(phonesProblem([n('919876500001')], [n('919876500001')])).toBeNull();
    expect(phonesProblem([n('919876500001'), n('9876500002')], [n('919876500001')])).toBe('code');
    expect(phonesProblem([n('919876500001'), n('+91 98765 00002')], [n('919876500001')])).toBeNull();
  });

  it('refuses the same number twice, however it is written', () => {
    expect(phonesProblem([n('919876500001'), n('+91 98765 00001')], [n('919876500001')])).toBe('twice');
  });
});
