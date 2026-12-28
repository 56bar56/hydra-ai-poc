import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Agent } from '../src/agent.ts';
import { createApp } from '../src/app.ts';
import { createLoginCheck, readAccess } from '../src/login.ts';
import type { Models } from '../src/models.ts';
import { badLogins, startLoginServer, type LoginServer } from './helpers/login-server.ts';

let login: LoginServer;
let server: Server;
let url: string;
const answer = vi.fn(async function* () {
  yield { type: 'done' as const, found: false, inputTokens: 0, outputTokens: 0 };
});

beforeAll(async () => {
  login = await startLoginServer();
  const agent = { usedTokens: 7, answer } as unknown as Agent;
  const models = { list: () => ({}) } as unknown as Models;
  server = createServer(createApp(agent, models, createLoginCheck({ login: login.login }), null));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await login.close();
});

const call = (path: string, token?: string, body?: unknown) =>
  fetch(`${url}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const question = { messages: [{ role: 'user', content: 'Hello?' }] };

it('answers a person, and passes on who asked', async () => {
  const token = await login.token();
  expect(await (await call('usage', token)).json()).toEqual({ usedTokens: 7, limitTokens: null });
  expect((await call('chat', token, question)).status).toBe(200);
  expect(answer).toHaveBeenCalledWith(
    question.messages,
    `Bearer ${token}`,
    expect.any(AbortSignal),
    undefined,
  );
});

it('refuses every wrong login, before the model is asked', async () => {
  answer.mockClear();
  for (const [name, token] of Object.entries({ nothing: undefined, ...(await badLogins(login)) })) {
    for (const response of [
      await call('usage', token),
      await call('models', token),
      await call('chat', token, question),
    ]) {
      expect(response.status, name).toBe(401);
    }
  }
  expect(answer).not.toHaveBeenCalled();
});

it('needs exactly one way to recognise people', () => {
  const settings = { LOGIN_ISSUER: 'http://a', LOGIN_CLIENT_ID: 'mazal', LOGIN_KEYS_URL: 'http://a/keys' };
  expect(readAccess(settings)).toHaveProperty('login');
  for (const env of [
    {},
    { LIBRARY_API_TOKEN: 'short' },
    { LOGIN_ISSUER: 'http://a' },
    { ...settings, LIBRARY_API_TOKEN: 'x'.repeat(16) },
  ]) {
    expect(readAccess(env)).toHaveProperty('problem');
  }
});
