import { describe, expect, it } from 'vitest';
import type { MessageTemplate } from '@/types';
import { blankKind, cleanBlanks, knownVariables, toEditorText, toMetaBody } from './template-blanks';
import { freeName, templateChecks, templateNameFrom, typedName } from './template-checks';
import { EMPTY_FORM, fieldProblem, formFrom, payloadFrom, withButton, type FormWords } from './template-form';
import { READY, READY_MESSAGES, WRITINGS } from './ready-messages';

const words: FormWords = {
  labels: { name: 'Name', date: 'Date', other: 'Detail' },
  examples: { name: 'Rahul', date: '5 January' },
  language: 'en_US',
};
const none = new Set<string>();

describe('blanks', () => {
  it('go to Meta as numbers and come back as words', () => {
    const text = 'Hi [Name], see you on [date] at [Detail]. Bye [Name].';
    const meta = toMetaBody(text, words.labels);
    expect(meta).toEqual({
      body_text: 'Hi {{1}}, see you on {{2}} at {{3}}. Bye {{4}}.',
      blanks: { 1: 'name', 2: 'date', 3: 'other', 4: 'name' },
    });
    expect(toEditorText(meta, words.labels)).toBe(text.replace('date', 'Date'));
  });

  it('fill the name wherever a template is used, and nothing else', () => {
    expect(knownVariables({ body_text: 'Hi {{1}}, on {{2}}.', blanks: { 1: 'name', 2: 'date' } })).toEqual({
      1: { type: 'field', value: 'name' },
    });
    expect(blankKind({ blanks: null }, 'customer_name')).toBe('name');
    expect(blankKind({ blanks: null }, 'company_name')).toBeUndefined();
    expect(knownVariables({ body_text: 'Hi {{1}}.', blanks: null })).toEqual({});
  });

  it('keep only what the column may hold', () => {
    expect(cleanBlanks({ 1: 'name', 2: 'x', a: 'date' })).toEqual({ 1: 'name' });
    expect(cleanBlanks('no')).toBeNull();
  });
});

describe('checks', () => {
  const ids = (body_text: string, more: Partial<Parameters<typeof templateChecks>[0]> = {}) =>
    templateChecks({ category: 'Utility', body_text, examples: [], ...more }).map((c) => c.id);

  it('stop what Meta refuses', () => {
    expect(ids('')).toEqual(['empty']);
    expect(ids('{{1}}, your order is ready', { examples: ['x'] })).toEqual(['bodyStartsWithBlank']);
    expect(ids('Your order number is now {{1}}', { examples: ['x'] })).toEqual(['bodyEndsWithBlank']);
    expect(ids('Your order {{1}} is ready to collect', { examples: [''] })).toEqual(['exampleMissing']);
  });

  it('warn about cost, blocking and typed names', () => {
    expect(ids('Your order is packed. Get 20% off now.')).toEqual(['offerAsUpdate']);
    expect(ids('We miss you, come back', { category: 'Marketing' })).toEqual(['noStop']);
    expect(ids('Hello Sachin, your file is ready')).toEqual(['personName']);
    expect(ids('Your file: https://bit.ly/abc')).toEqual(['shortLink']);
    expect(ids('Your order is packed. Feel free to call us.')).toEqual([]);
  });

  it('read a name only where it is one', () => {
    expect(typedName('hello sachin kese ho')).toBe('sachin');
    expect(typedName('Hi there, how are you')).toBeNull();
    expect(typedName('Hi your order is ready')).toBeNull();
  });

  it('give a free name', () => {
    expect(freeName('offer', new Set(['offer', 'offer_2']))).toBe('offer_3');
    expect(templateNameFrom('Hi [Name], your Order is ready now', none)).toBe('your_order_is_ready');
    expect(templateNameFrom('नमस्ते', new Set(['message']))).toBe('message_2');
  });
});

describe('the form', () => {
  it('becomes what Meta wants, with examples, a name and the language', () => {
    const payload = payloadFrom(
      { ...EMPTY_FORM, text: 'नमस्ते [Name], [Date] को [Detail] लाएं।', details: ['PAN'] },
      words,
      none,
    );
    expect(payload).toMatchObject({
      name: 'message',
      language: 'hi',
      body_text: 'नमस्ते {{1}}, {{2}} को {{3}} लाएं।',
      sample_values: { body: ['Rahul', '5 January', 'PAN'] },
      blanks: { 1: 'name', 2: 'date', 3: 'other' },
    });
    expect(fieldProblem(payload)).toBeNull();
  });

  it('comes back the same from a saved draft', () => {
    const form = { ...EMPTY_FORM, text: 'Hi [Name], bring [Detail] please.', details: ['PAN'], name: 'bring', language: 'en_US' };
    const payload = payloadFrom(form, words, none);
    expect(formFrom({ ...payload, id: 'x' } as unknown as MessageTemplate, words)).toEqual(form);
  });

  it('says which field is missing', () => {
    const problem = (form: Partial<typeof EMPTY_FORM>) =>
      fieldProblem(payloadFrom({ ...EMPTY_FORM, text: 'All good here.', ...form }, words, none));
    expect(problem({ header: 'image' })).toBe('media');
    expect(problem({ header: 'text' })).toBe('title');
    expect(problem({ buttons: [{ type: 'URL', text: 'Go', url: 'example' }] })).toBe('link');
    expect(problem({ buttons: [{ type: 'PHONE_NUMBER', text: 'Call', phone_number: '12' }] })).toBe('phone');
    expect(problem({ buttons: [{ type: 'PHONE_NUMBER', text: 'Call', phone_number: '+91 98765 43210' }] })).toBeNull();
  });

  it('keeps reply buttons side by side', () => {
    const stop = { type: 'QUICK_REPLY' as const, text: 'Stop' };
    const site = { type: 'URL' as const, text: 'Site', url: 'https://a.in' };
    expect(withButton([stop, site], { type: 'QUICK_REPLY', text: 'Yes' }).map((b) => b.text)).toEqual(['Stop', 'Yes', 'Site']);
  });
});

describe('ready messages', () => {
  it.each(READY_MESSAGES.flatMap((id) => WRITINGS.map((writing) => [id, writing] as const)))(
    '%s in %s passes every check',
    (id, writing) => {
      const { body, blanks, category } = READY[id];
      const form = {
        ...EMPTY_FORM,
        category,
        text: toEditorText({ body_text: body[writing], blanks }, words.labels),
        details: ['a', 'b', 'c'],
        buttons: category === 'Marketing' ? [{ type: 'QUICK_REPLY' as const, text: writing === 'hindi' ? 'बंद करो' : 'Stop promotions' }] : [],
      };
      const payload = payloadFrom(form, words, none);
      expect(payload.blanks).toEqual(blanks);
      expect(templateChecks({ ...payload, examples: payload.sample_values?.body ?? [] })).toEqual([]);
      expect(fieldProblem(payload)).toBeNull();
    },
  );
});
