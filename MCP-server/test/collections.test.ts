import { afterEach, beforeEach, expect, it } from 'vitest';
import type * as Ui from '../../barbot/src/api/types.ts';
import { startApp, type TestApp } from './helpers/app.ts';

let app: TestApp;
beforeEach(async () => {
  app = await startApp();
});
afterEach(() => app.close());

/** Like app.api, but some of these answers have no body. */
async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${app.url}/api${path}`, {
    method,
    headers: { authorization: 'Bearer test-token-0123456789', 'content-type': 'application/json' },
    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, body: text ? (JSON.parse(text) as any) : null };
}
const list = async () => (await call('GET', '/collections')).body as Ui.Collection[];
const create = async (name: string) => (await call('POST', '/collections', { name })).body as Ui.Collection;

it('creates, changes and deletes a collection', async () => {
  const created = await call('POST', '/collections', { name: ' נהלי HR ', description: ' שכר ' });
  expect(created).toEqual({
    status: 201,
    body: {
      id: expect.any(String),
      name: 'נהלי HR',
      description: 'שכר',
      documentIds: [],
      createdAt: expect.stringMatching(/Z$/),
    },
  });
  const { id } = created.body;
  expect(await call('PATCH', `/collections/${id}`, { description: '' })).toMatchObject({
    status: 200,
    body: { name: 'נהלי HR', description: '' },
  });
  expect((await call('PATCH', `/collections/${id}`, { name: 'נהלי hr' })).status).toBe(200); // its own name
  expect(await call('DELETE', `/collections/${id}`)).toEqual({ status: 204, body: null });
  expect((await call('DELETE', `/collections/${id}`)).body.error.code).toBe('COLLECTION_NOT_FOUND');
  expect(await list()).toEqual([]);
});

it('refuses a name that is taken, empty or too long, and a broken body', async () => {
  await create('Security');
  const other = await create('Other');
  const taken = { status: 409, body: { error: { code: 'COLLECTION_EXISTS' } } };
  expect(await call('POST', '/collections', { name: 'SECURITY' })).toMatchObject(taken);
  expect(await call('PATCH', `/collections/${other.id}`, { name: 'security' })).toMatchObject(taken);
  for (const body of [{ name: '  ' }, { name: 'x'.repeat(61) }, {}, '{"name":']) {
    expect(await call('POST', '/collections', body)).toMatchObject({
      status: 400,
      body: { error: { code: 'INVALID_INPUT' } },
    });
  }
  // Two requests at once cannot both get the same name.
  const both = await Promise.all([1, 2].map(() => call('POST', '/collections', { name: 'Race' })));
  expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
});

it('puts a document in several collections, all or nothing', async () => {
  const file = await app.addUpload('a.md', 'text');
  const [a, b] = [await create('A'), await create('B')];
  const assign = (collectionIds: unknown, id = file.id) =>
    call('PUT', `/documents/${id}/collections`, { collectionIds });
  const members = async () => (await list()).map(({ documentIds }) => documentIds);

  expect(await assign([a.id, b.id, b.id])).toEqual({ status: 204, body: null });
  expect(await members()).toEqual([[file.id], [file.id]]);
  expect(await assign([a.id, 'unknown'])).toMatchObject({ status: 404 });
  expect(await members()).toEqual([[file.id], [file.id]]);
  expect((await assign([a.id], 'unknown')).body.error.code).toBe('FILE_NOT_FOUND');
  expect((await assign('no list')).status).toBe(400);

  await call('DELETE', `/collections/${a.id}`);
  expect((await app.api('/api/documents')).body).toHaveLength(1);
  await app.tool('delete_file', { file_id: file.id });
  expect(await members()).toEqual([[]]);
});
