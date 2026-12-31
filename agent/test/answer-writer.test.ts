import { expect, it } from 'vitest';
import { AnswerWriter, findQuote } from '../src/answer-writer.ts';
import type { ChatEvent, Source } from '../src/events.ts';

const source = (name: string, passage = 'Text.'): Source => ({
  documentId: name,
  documentName: name,
  location: { kind: 'page', value: '1' },
  passage,
});

/** A list of texts is written in several steps. */
function write(text: string | string[], sources: Source[], size = 1) {
  const writer = new AnswerWriter(sources);
  const events: ChatEvent[] = [];
  for (const step of [text].flat()) {
    writer.startStep();
    for (let i = 0; i < step.length; i += size) events.push(...writer.push(step.slice(i, i + size)));
    events.push(...writer.finishStep());
  }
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

it('decides from the last step, and starts a new paragraph for each step', () => {
  const sources = [source('a'), source('b')];
  for (const size of [1, 2, 3, 100]) {
    expect(write(['Let me search again.', 'NOT_FOUND'], sources, size)).toEqual({
      answer: 'Let me search again.',
      cited: [],
      found: false,
    });
    expect(write(['NOT_FOUND', 'You get 18 days [2].'], sources, size)).toEqual({
      answer: 'You get 18 days [1].',
      cited: ['1:b'],
      found: true,
    });
    expect(write(['First [2].', ' \n', 'NOT_FOUND', '[1] and [2]'], sources, size)).toEqual({
      answer: 'First [1].\n\n[2] and [1]',
      cited: ['1:b', '2:a'],
      found: true,
    });
  }
});

it('leaves code unchanged, however the text is split', () => {
  const sources = [source('a'), source('b')];
  const cases: [text: string, answer: string, cited: string[]][] = [
    ['See [2] `items[0]` and `items[1]` [2].', 'See [1] `items[0]` and `items[1]` [1].', ['1:b']],
    ['``items[1] ` [0]`` [1]', '``items[1] ` [0]`` [1]', ['1:a']],
    [
      'A [2]\n```ts\nitems[0] = items[1]; // NOT_FOUND\n```\nB [2]',
      'A [1]\n```ts\nitems[0] = items[1]; // NOT_FOUND\n```\nB [1]',
      ['1:b'],
    ],
    ['- list:\n  ~~~\n  a[1]\n  ```\n  ~~~\n[2]', '- list:\n  ~~~\n  a[1]\n  ```\n  ~~~\n[1]', ['1:b']],
    ['```\na[1]', '```\na[1]', []],
    // Not code: never closed, closed only in another paragraph, or escaped.
    ['A ` b [2] c [9].', 'A ` b [1] c .', ['1:b']],
    ['A ` b [2]\n\nC ` d [2]', 'A ` b [1]\n\nC ` d [1]', ['1:b']],
    ['\\`a[2]\\` [1]', '\\`a[1]\\` [2]', ['1:b', '2:a']],
    ['NOT`x[1]`', 'NOT`x[1]`', []],
  ];
  for (const [text, answer, cited] of cases) {
    for (let size = 1; size <= text.length; size++) {
      expect(write(text, sources, size)).toEqual({ answer, cited, found: true });
    }
  }
});

it('does not wait for the end of a code block or a line', () => {
  const writer = new AnswerWriter([]);
  const push = (text: string) => writer.push(text).map((event) => (event.type === 'delta' ? event.text : ''));
  expect(push('Some words ')).toEqual(['Some words ']);
  expect(push('\n```ts\nconst a = 1;')).toEqual(['\n', '```ts\nconst a = 1;']);
  expect(push(' // more')).toEqual([' // more']);
});

it('quotes the sentence that supports the claim', () => {
  const passage = 'הנהלים החדשים.\nכל עובד זכאי ל-18 ימי חופשה בשנה. יש לתאם מראש.\nVersion 2.5 is out.';
  expect(findQuote(passage, 'לעובדים יש 18 ימי חופשה')).toBe('כל עובד זכאי ל-18 ימי חופשה בשנה.');
  expect(findQuote(passage, 'Something else. The version is 2.5')).toBe('Version 2.5 is out.');
  expect(findQuote(passage, '???')).toBe(passage);
  // A footnote number is not part of the year.
  expect(findQuote('נוסד ב-1970.\nתוקן ב-1968²⁷.', 'It was 1968')).toBe('תוקן ב-1968²⁷.');
  // A row of a table is one quote.
  const table = '| Plan | Note |\n|---|---|\n| Free | Ask first. Then start. |\n| Basic | Pay 99. |';
  expect(findQuote(table, 'With Free you ask first')).toBe('| Free | Ask first. Then start. |');
});
