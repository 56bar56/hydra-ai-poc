import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';

/** A login system that only has what our checks need: a key, and an address that publishes it. */
export async function startLoginServer() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const stranger = await generateKeyPair('RS256');
  const keys = { keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] };
  const logouts: { method: string | undefined; path: string | undefined; body: string }[] = [];
  const state = { isDown: false };

  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (state.isDown) return response.writeHead(502).end('<h1>Bad gateway</h1>');
    if (request.url === '/keys') {
      return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(keys));
    }
    logouts.push({ method: request.method, path: request.url, body });
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = {
    issuer: 'http://login.example/realms/test',
    clientId: 'mazal',
    keysUrl: `${url}/keys`,
    logoutUrl: `${url}/logout`,
  };

  /** A correct login, unless something is changed. undefined removes a claim. */
  const token = (changes: JWTPayload = {}, { isFake = false, algorithm = 'RS256' } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: login.issuer,
      aud: login.clientId,
      sub: 'p-1',
      iat: now,
      exp: now + 300,
      name: 'דנה לוי',
      email: 'dana@example.org',
      ...changes,
    };
    const defined = Object.fromEntries(Object.entries(claims).filter(([, value]) => value !== undefined));
    if (algorithm === 'HS256') {
      return new SignJWT(defined)
        .setProtectedHeader({ alg: 'HS256', kid: 'k1' })
        .sign(new TextEncoder().encode(JSON.stringify(keys.keys[0])));
    }
    return new SignJWT(defined)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .sign(isFake ? stranger.privateKey : privateKey);
  };

  return {
    login,
    logouts,
    state,
    token,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export type LoginServer = Awaited<ReturnType<typeof startLoginServer>>;

/** Every way a login can be wrong. Each must be refused. */
export async function badLogins({ token, login }: LoginServer): Promise<Record<string, string>> {
  const now = Math.floor(Date.now() / 1000);
  const good = await token();
  const [head, body, signature] = good.split('.') as [string, string, string];
  const changed = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), sub: 'someone-else' }),
  );
  const none = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
  return {
    'made up': 'abc.def.ghi',
    'signed by someone else': await token({}, { isFake: true }),
    'changed after signing': `${head}.${changed.toString('base64url')}.${signature}`,
    'without a signature': `${none}.${body}.`,
    'signed with the public key as a password': await token({}, { algorithm: 'HS256' }),
    expired: await token({ iat: now - 600, exp: now - 60 }),
    'without an end': await token({ exp: undefined }),
    'for another app': await token({ aud: 'payroll' }),
    'made for another app, but also sent to us': await token({
      aud: [login.clientId, 'payroll'],
      azp: 'payroll',
    }),
    'from another login system': await token({ iss: 'http://evil.example' }),
    'without a person': await token({ sub: undefined }),
  };
}
