import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const LOCAL_NAMES = ['127.0.0.1', 'localhost', '[::1]'];

/**
 * Stops websites from reaching the server through the user's browser. Only this computer's own names and
 * `allowedHosts` are accepted as Host, and only known sites as Origin. Programs that are not browsers send no Origin.
 */
export function checkHostAndOrigin(allowedOrigins: string[], allowedHosts: string[]) {
  const names = new Set([...LOCAL_NAMES, ...allowedHosts]);
  return (request: Request, response: Response, next: NextFunction): void => {
    const host = request.headers.host ?? '';
    const origin = request.headers.origin;
    const url = URL.canParse(`http://${host}`) ? new URL(`http://${host}`) : null;
    if (!url || !names.has(url.hostname)) {
      refuse(response, 403, 'HOST_NOT_ALLOWED', 'Call this server as 127.0.0.1 or localhost.');
    } else if (origin !== undefined && origin !== url.origin && !allowedOrigins.includes(origin)) {
      refuse(response, 403, 'ORIGIN_NOT_ALLOWED', 'Add this website to allowedOrigins in the server config.');
    } else {
      next();
    }
  };
}

export function requireToken(token: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = digest(token);
  return (request: Request, response: Response, next: NextFunction): void => {
    const given = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (given !== undefined && timingSafeEqual(digest(given), expected)) return next();
    response.setHeader('WWW-Authenticate', 'Bearer');
    refuse(
      response,
      401,
      'UNAUTHORIZED',
      'Send the header "Authorization: Bearer <token>" with the correct token.',
    );
  };
}

function refuse(response: Response, status: number, code: string, message: string): void {
  response.status(status).json({ error: { code, message } });
}
