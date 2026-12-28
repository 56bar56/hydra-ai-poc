import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type * as Ui from '../../barbot/src/api/types.ts';
import type { Feedback } from '../src/feedback/feedback.ts';
import { startApp, TOKEN, type TestApp } from './helpers/app.ts';

// The type check fails here if the server and the UI no longer agree on the format.
type Same<A extends B, B extends C, C = A> = [A, B, C];
export type Contract = Same<Feedback, Ui.SavedFeedback>;

let app: TestApp;
beforeEach(async () => {
  app = await startApp();
});
afterEach(() => app.close());

async function call(method: string, path = '', body?: unknown) {
  const response = await fetch(`${app.url}/api/feedback${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, body: text ? (JSON.parse(text) as any) : null };
}

const feedback: Ui.AnswerFeedback = {
  rating: 'down',
  reason: 'wrong_source',
  comment: 'עמוד לא נכון',
  question: 'כמה ימי חופשה?',
  answer: '18 ימים [1]',
  sources: [{ documentId: 'd1', documentName: 'נהלים.pdf', location: { kind: 'page', value: '2' } }],
  model: 'Qwen3 4B',
};

it('saves an answer that cites a section with a long heading path', async () => {
  const value = Array.from({ length: 9 }, (_, i) => `${i} ${'long heading '.repeat(40)}`).join(' > ');
  const sources = [{ ...feedback.sources[0]!, location: { kind: 'section', value } }];
  expect((await call('PUT', `/${randomUUID()}`, { ...feedback, sources })).status).toBe(204);
});

it('saves, replaces and deletes feedback', async () => {
  const [first, second] = [randomUUID(), randomUUID()];
  expect(await call('PUT', `/${first}`, feedback)).toEqual({ status: 204, body: null });
  await call('PUT', `/${second}`, { ...feedback, rating: 'up', reason: null, comment: '' });
  expect((await call('GET')).body.map(({ id }: Feedback) => id)).toEqual([second, first]);

  await call('PUT', `/${first}`, { ...feedback, comment: ' changed ' });
  const { body } = await call('GET');
  expect(body).toHaveLength(2);
  expect(body[0]).toEqual({
    ...feedback,
    comment: 'changed',
    id: first,
    savedAt: expect.stringMatching(/Z$/),
  });

  expect((await call('DELETE', `/${first}`)).status).toBe(204);
  expect(await call('DELETE', `/${first}`)).toMatchObject({
    status: 404,
    body: { error: { code: 'FEEDBACK_NOT_FOUND' } },
  });
  expect((await call('GET')).body).toHaveLength(1);
});

it('refuses feedback that makes no sense', async () => {
  const wrong: [string, object][] = [
    ['not-a-uuid', feedback],
    [randomUUID(), { ...feedback, rating: 'maybe' }],
    [randomUUID(), { ...feedback, rating: 'up' }], // with a reason
    [randomUUID(), { ...feedback, reason: 'invented' }],
    [randomUUID(), { ...feedback, comment: 'x'.repeat(1001) }],
    [randomUUID(), { ...feedback, question: '' }],
  ];
  for (const [id, body] of wrong) {
    expect(await call('PUT', `/${id}`, body)).toMatchObject({
      status: 400,
      body: { error: { code: 'INVALID_INPUT' } },
    });
  }
  expect((await call('GET')).body).toEqual([]);
  expect((await fetch(`${app.url}/api/feedback`)).status).toBe(401);
});
