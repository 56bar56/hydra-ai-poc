import { expect, it } from 'vitest';
import { AnswerWriter, findQuote } from '../src/answer-writer.ts';
import type { ChatEvent, Source } from '../src/events.ts';

const source = (name: string, passage = 'Text.'): Source => ({
  documentId: name,
  documentName: name,
  location: { kind: 'page', value: '1' },
  passage,
});

function write(text: string, sources: Source[], size = 1) {
  const writer = new AnswerWriter(sources);
  const events: ChatEvent[] = [];
  for (let i = 0; i < text.length; i += size) events.push(...writer.push(text.slice(i, i + size)));
  events.push(...writer.finish());
  const answer = events.map((event) => (event.type === 'delta' ? event.text : '')).join('');
  const cited = events.flatMap((event) =>
    event.type === 'citation' ? [`${event.number}:${event.documentName}`] : [],
  );
  return { answer, cited, found: writer.found };
}

it('numbers citations by appearance, however the text is split', () => {
  const sources = [source('a'), source('b'), source('c')];
  for (const size of [1, 2, 3, 100]) {
    expect(write('שלום [3], again [3] and [1, 3].', sources, size)).toEqual({
      answer: 'שלום [1], again [1] and [2][1].',
      cited: ['1:c', '2:a'],
      found: true,
    });
  }
});

it('removes markers of sources that do not exist, and keeps other brackets', () => {
  const { answer, cited } = write('A [9] b [0] c [x] d [1', [source('a')]);
  expect(answer).toBe('A  b  c [x] d [1');
  expect(cited).toEqual([]);
});

it('recognizes that there is no answer', () => {
  for (const text of ['NOT_FOUND', ' \nNOT_FOUND. Sorry', 'NOT_FO', '']) {
    expect(write(text, [])).toEqual({ answer: '', cited: [], found: false });
  }
  expect(write('NOTE: yes', []).answer).toBe('NOTE: yes');
  expect(write('Yes, NATO. NOT_FOUND', [])).toMatchObject({ answer: 'Yes, NATO. ', found: true });
  expect(write('Plan N', []).answer).toBe('Plan N');
});

it('quotes the sentence that supports the claim', () => {
  const passage = 'הנהלים החדשים.\nכל עובד זכאי ל-18 ימי חופשה בשנה. יש לתאם מראש.\nVersion 2.5 is out.';
  expect(findQuote(passage, 'לעובדים יש 18 ימי חופשה')).toBe('כל עובד זכאי ל-18 ימי חופשה בשנה.');
  expect(findQuote(passage, 'Something else. The version is 2.5')).toBe('Version 2.5 is out.');
  expect(findQuote(passage, '???')).toBe(passage);
});
