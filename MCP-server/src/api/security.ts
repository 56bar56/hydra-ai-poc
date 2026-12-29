import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { LoginError, type CheckLogin } from '../login.ts';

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

/** Lets only known people through. The person is then in `response.locals.person`. */
export function requireLogin(check: CheckLogin) {
  const logger = new Logger('Login');
  return (request: Request, response: Response, next: NextFunction): void => {
    check(request.headers.authorization).then(
      (person) => {
        response.locals.person = person;
        next();
      },
      (error: unknown) => {
        if (error instanceof LoginError && error.reason === 'refused') {
          response.setHeader('WWW-Authenticate', 'Bearer');
          return refuse(response, 401, 'UNAUTHORIZED', `${error.message} Log in and try again.`);
        }
        logger.error(error instanceof LoginError ? error.message : 'The login check failed.');
        refuse(response, 503, 'LOGIN_UNAVAILABLE', 'The login cannot be checked right now. Try again soon.');
      },
    );
  };
}

function refuse(response: Response, status: number, code: string, message: string): void {
  response.status(status).json({ error: { code, message } });
}
