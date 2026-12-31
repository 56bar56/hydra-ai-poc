import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

// agent/src/login.ts has the same checks. Change both together.

/** Who makes a call. */
export interface Person {
  /** Never changes, and is not an email address. */
  id: string;
  name: string;
  email: string | null;
}

/** The organisation's login system. It speaks OpenID Connect. */
export interface LoginSettings {
  /** The address that logins must come from, exactly as the login system writes it in them. */
  issuer: string;
  /** Our name in the login system. Logins for other apps are refused. */
  clientId: string;
  /** Where the login system publishes its public keys. */
  keysUrl: string;
  /** Where to end someone's login, if the login system can do that. */
  logoutUrl?: string | undefined;
}

/** With a shared token there is no login, and everyone is the same local person. Only for one computer. */
export type Access = { token: string } | { login: LoginSettings };

export class LoginError extends Error {
  readonly reason: 'refused' | 'unavailable';

  constructor(reason: LoginError['reason'], message: string) {
    super(message);
    this.name = 'LoginError';
    this.reason = reason;
  }
}

/** Returns who sent this Authorization header, or throws a LoginError. */
export type CheckLogin = (authorization: string | undefined) => Promise<Person>;

const LOCAL_PERSON: Person = { id: 'local', name: 'Local user', email: null };
// Only signatures with a private key. With HS256, our public settings would be enough to make a login.
const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];
const CLOCK_TOLERANCE_SECONDS = 5;

export const bearerToken = (authorization: string | undefined) =>
  /^Bearer +(\S+)$/i.exec(authorization ?? '')?.[1];

export function createLoginCheck(access: Access): CheckLogin {
  const check = 'token' in access ? checkSharedToken(access.token) : checkLoginToken(access.login);
  return async (authorization) => {
    const token = bearerToken(authorization);
    if (token === undefined) throw new LoginError('refused', 'There is no login in the request.');
    return check(token);
  };
}

function checkSharedToken(token: string): (given: string) => Promise<Person> {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = digest(token);
  return async (given) => {
    if (timingSafeEqual(digest(given), expected)) return LOCAL_PERSON;
    throw new LoginError('refused', 'The token is wrong.');
  };
}

function checkLoginToken({ issuer, clientId, keysUrl }: LoginSettings): (token: string) => Promise<Person> {
  const keys = createRemoteJWKSet(new URL(keysUrl));
  return async (token) => {
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(token, keys, {
        issuer,
        audience: clientId,
        algorithms: ALGORITHMS,
        requiredClaims: ['exp', 'iat', 'sub'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      }));
    } catch (error) {
      throw toLoginError(error);
    }
    // A login can be meant for several apps, and then "azp" is the one it was made for.
    if (claims.azp !== undefined && claims.azp !== clientId) {
      throw new LoginError('refused', 'The login was made for another app.');
    }
    const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value : null);
    const id = text(claims.sub);
    if (!id) throw new LoginError('refused', 'The login does not say who it is for.');
    const email = text(claims.email);
    return { id, name: text(claims.name) ?? text(claims.preferred_username) ?? email ?? id, email };
  };
}

/** The messages never include the token. */
function toLoginError(error: unknown): LoginError {
  if (error instanceof errors.JWTExpired) return new LoginError('refused', 'The login has expired.');
  // The generic error is thrown when the login system answers without its keys.
  const isRefusal =
    error instanceof errors.JOSEError &&
    !(error instanceof errors.JWKSTimeout) &&
    !(error instanceof errors.JWKSInvalid) &&
    error.code !== errors.JOSEError.code;
  if (isRefusal) return new LoginError('refused', 'The login is not valid.');
  return new LoginError('unavailable', 'The login system does not answer, so nobody can be checked.');
}

/** Reads the environment. Exactly one of the two ways must be set, so a mistake cannot turn off the login. */
export function readAccess(env: NodeJS.ProcessEnv): Access | { problem: string } {
  const read = (name: string) => env[name]?.trim() || undefined;
  const token = read('LIBRARY_API_TOKEN');
  const names = ['LOGIN_ISSUER', 'LOGIN_CLIENT_ID', 'LOGIN_KEYS_URL'] as const;
  const [issuer, clientId, keysUrl] = names.map(read);
  const logoutUrl = read('LOGIN_LOGOUT_URL');

  if (!issuer && !clientId && !keysUrl && !logoutUrl) {
    if (token && token.length >= 16) return { token };
    return {
      problem:
        'Set LIBRARY_API_TOKEN to a secret of at least 16 characters, or LOGIN_ISSUER, LOGIN_CLIENT_ID and LOGIN_KEYS_URL to use a login system.',
    };
  }
  if (token) {
    return {
      problem:
        'LIBRARY_API_TOKEN and LOGIN_ISSUER are both set. Keep only one: the shared token or the login.',
    };
  }
  if (!issuer || !clientId || !keysUrl) {
    return { problem: `The login also needs ${names.filter((name) => !read(name)).join(' and ')}.` };
  }
  for (const [name, url] of [
    ['LOGIN_KEYS_URL', keysUrl],
    ['LOGIN_LOGOUT_URL', logoutUrl],
  ] as const) {
    if (url && !/^https?:\/\//.test(url)) return { problem: `${name} must be an http or https address.` };
  }
  return { login: { issuer, clientId, keysUrl, logoutUrl } };
}

/** Ends the login in the login system. Without this, the next visit would log in again without asking. */
export async function endLogin(logoutUrl: string, token: string): Promise<void> {
  const response = await fetch(logoutUrl, {
    method: 'POST', // so the token is not in an address, which could be logged
    body: new URLSearchParams({ id_token_hint: token }),
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  await response.body?.cancel();
  if (response.status >= 400)
    throw new Error(`The login system answered the logout with ${response.status}.`);
}
