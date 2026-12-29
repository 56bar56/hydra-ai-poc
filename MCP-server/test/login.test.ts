import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '../../barbot/src/api/types.ts';
import { loadAccess, parseConfig } from '../src/config.ts';
import { FakeEmbedder, startApp, TOKEN, type TestApp } from './helpers/app.ts';
import { badLogins, startLoginServer, type LoginServer } from './helpers/login-server.ts';

let server: LoginServer;
let app: { url: string; close: () => Promise<void> };

beforeAll(async () => {
  server = await startLoginServer();
  const token = await server.token();
  app = await startApp({}, new FakeEmbedder(), undefined, { login: server.login }, token);
});
afterAll(async () => {
  await app.close();
  await server.close();
});
beforeEach(() => {
  server.state.isDown = false;
});

const call = (path: string, token?: string, init: RequestInit = {}) =>
  fetch(app.url + path, {
    ...init,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...init.headers },
  });

it('knows the person', async () => {
  const response = await call('/api/me', await server.token());
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await response.json()) as Ui.Me).toEqual({
    id: 'p-1',
    name: 'דנה לוי',
    email: 'dana@example.org',
    canLogOut: true,
  });
  const nameless = await server.token({ name: undefined, email: undefined, preferred_username: 'dana' });
  expect(await (await call('/api/me', nameless)).json()).toMatchObject({ name: 'dana', email: null });
});

it('accepts a login that names several apps, when it was made for us', async () => {
  const token = await server.token({ aud: ['other', server.login.clientId], azp: server.login.clientId });
  expect((await call('/api/me', token)).status).toBe(200);
});

it('refuses every wrong login, on every kind of call', async () => {
  const paths = [
    '/api/me',
    '/api/documents',
    '/api/documents/x/content',
    '/api/search?q=a',
    '/api/feedback',
    '/mcp',
  ];
  const logins = { nothing: undefined, 'the shared token': TOKEN, ...(await badLogins(server)) };
  for (const [name, token] of Object.entries(logins)) {
    for (const path of paths) {
      const response = await call(path, token);
      expect(response.status, `${name} on ${path}`).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    }
  }
});

it('does not believe headers that name a person', async () => {
  const claims = {
    'x-forwarded-user': 'p-2',
    'x-forwarded-email': 'boss@example.org',
    'x-auth-request-user': 'p-2',
  };
  expect((await call('/api/me', undefined, { headers: claims })).status).toBe(401);
  const me = await call('/api/me', await server.token(), { headers: claims });
  expect(await me.json()).toMatchObject({ id: 'p-1', email: 'dana@example.org' });
});

it('lets MCP clients in only with the login of a person', async () => {
  const connect = async (token: string) => {
    const client = new Client({ name: 'test', version: '1.0.0' });
    const requestInit = { headers: { authorization: `Bearer ${token}` } };
    await client.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), { requestInit }));
    return client;
  };
  const client = await connect(await server.token());
  expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  await client.close();
  await expect(connect(TOKEN)).rejects.toThrow();
});

it('ends the login without putting it in an address', async () => {
  const token = await server.token();
  expect((await call('/api/logout', token, { method: 'POST' })).status).toBe(204);
  expect(server.logouts).toEqual([{ method: 'POST', path: '/logout', body: `id_token_hint=${token}` }]);
  expect((await call('/api/logout', undefined, { method: 'POST' })).status).toBe(401);
});

describe('when the login system is down', () => {
  it('lets nobody in, says so, and logs no token', async () => {
    const down = await startLoginServer();
    down.state.isDown = true;
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const other = await startApp({}, new FakeEmbedder(), undefined, { login: down.login }, null);
    try {
      const token = await down.token();
      const response = await fetch(`${other.url}/api/me`, { headers: { authorization: `Bearer ${token}` } });
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error: { code: 'LOGIN_UNAVAILABLE' } });
      down.state.isDown = false;
      expect(
        (await fetch(`${other.url}/api/me`, { headers: { authorization: `Bearer ${token}` } })).status,
      ).toBe(200);
      down.state.isDown = true;
      const logout = { method: 'POST', headers: { authorization: `Bearer ${token}` } };
      expect((await fetch(`${other.url}/api/logout`, logout)).status).toBe(500);
      const output = logged.mock.calls.map(([text]) => String(text)).join('');
      expect(output).toContain('does not answer');
      expect(output).toContain('Could not end a login');
      expect(output).not.toContain(token.split('.')[2]);
    } finally {
      logged.mockRestore();
      await other.close();
      await down.close();
    }
  });
});

it('has no login on one computer with the shared token', async () => {
  const local: TestApp = await startApp();
  expect((await local.api('/api/me')).body).toEqual({
    id: 'local',
    name: 'Local user',
    email: null,
    canLogOut: false,
  });
  await local.close();
});

describe('settings', () => {
  const login = { LOGIN_ISSUER: 'http://a', LOGIN_CLIENT_ID: 'mazal', LOGIN_KEYS_URL: 'http://a/keys' };
  const load = (env: Record<string, string>, config = {}) => loadAccess(parseConfig(config), env);

  it('uses the login or the shared token', () => {
    expect(load(login)).toMatchObject({ login: { issuer: 'http://a', clientId: 'mazal' } });
    expect(load({ LIBRARY_API_TOKEN: TOKEN })).toEqual({ token: TOKEN });
    expect(load(login, { host: '0.0.0.0' })).toHaveProperty('login');
  });

  it.each([
    [{}, /LIBRARY_API_TOKEN/],
    [{ LIBRARY_API_TOKEN: 'short' }, /16 characters/],
    [{ ...login, LIBRARY_API_TOKEN: TOKEN }, /Keep only one/],
    [{ LOGIN_ISSUER: 'http://a' }, /LOGIN_CLIENT_ID and LOGIN_KEYS_URL/],
    [{ ...login, LOGIN_KEYS_URL: 'file:///keys' }, /http/],
  ])('refuses to start with %j', (env, message) => {
    expect(() => load(env as Record<string, string>)).toThrow(message);
  });

  it('needs a login when other computers can reach the server', () => {
    expect(() => load({ LIBRARY_API_TOKEN: TOKEN }, { host: '0.0.0.0' })).toThrow(/needs a login/);
  });
});
