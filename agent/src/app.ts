import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { toErrorCode, type Agent } from './agent.ts';
import type { ChatEvent } from './events.ts';
import { LoginError, type CheckLogin } from './login.ts';
import { ModelError, type Models } from './models.ts';

const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(100_000) }))
    .min(1)
    .refine((messages) => messages.every(({ role }, i) => role === (i % 2 ? 'assistant' : 'user')), {
      message: 'must take turns, starting with user',
    })
    .refine((messages) => messages.at(-1)?.role === 'user', { message: 'must end with a question' }),
  /** Answer only from these documents. Missing means all of them, and an empty list means none. */
  documentIds: z.array(z.string().max(100)).max(10_000).optional(),
});

const choiceSchema = z.object({ label: z.string().max(200), apiKey: z.string().trim().max(1000).optional() });

/** The chat API of the UI. Its contract is in barbot/README.md. */
export function createApp(
  agent: Agent,
  models: Models,
  checkLogin: CheckLogin,
  tokenLimit: number | null,
): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use(async (request, response, next) => {
    try {
      response.locals.person = await checkLogin(request.headers.authorization);
    } catch (error) {
      if (!(error instanceof LoginError)) throw error;
      if (error.reason === 'refused') {
        return sendError(response, 401, 'UNAUTHORIZED', `${error.message} Log in and try again.`);
      }
      console.error(error.message);
      return sendError(response, 503, 'LOGIN_UNAVAILABLE', 'The login cannot be checked right now.');
    }
    next();
  });

  app.get('/api/usage', (_request, response) => {
    response.json({ usedTokens: agent.usedTokens, limitTokens: tokenLimit });
  });

  app.get('/api/models', (_request, response) => {
    response.json(models.list());
  });

  app.put('/api/models', express.json({ limit: '10kb' }), async (request, response) => {
    const input = choiceSchema.safeParse(request.body);
    if (!input.success) return sendError(response, 400, 'INVALID_INPUT', z.prettifyError(input.error));
    try {
      await models.choose(input.data.label, input.data.apiKey);
    } catch (error) {
      if (!(error instanceof ModelError)) throw error;
      console.error(`Could not change to ${input.data.label}: ${error.message}`);
      return sendError(response, 422, error.code, error.message);
    }
    response.json(models.list());
  });

  app.post('/api/chat', express.json({ limit: '2mb' }), async (request, response) => {
    const input = chatSchema.safeParse(request.body);
    if (!input.success) return sendError(response, 400, 'INVALID_INPUT', z.prettifyError(input.error));

    const { messages, documentIds } = input.data;
    const authorization = request.headers.authorization!; // checked above
    // The UI closes the connection when the user stops the answer.
    const stop = new AbortController();
    response.on('close', () => stop.abort());
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    response.flushHeaders();
    const send = ({ type, ...data }: ChatEvent) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      for await (const event of agent.answer(messages, authorization, stop.signal, documentIds)) send(event);
    } catch (error) {
      if (stop.signal.aborted) return;
      console.error('Answering failed:', error);
      send({ type: 'error', code: toErrorCode(error) });
    }
    response.end();
  });

  app.use((_request, response) => sendError(response, 404, 'ROUTE_NOT_FOUND', 'There is no such route.'));
  // Express knows that this handles errors because it has four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((error: { status?: number }, _request: Request, response: Response, _next: NextFunction) => {
    if (error.status && error.status < 500) {
      return sendError(
        response,
        error.status,
        'INVALID_INPUT',
        'The body is not valid JSON or is too large.',
      );
    }
    console.error('A request failed:', error);
    sendError(response, 500, 'INTERNAL_ERROR', 'Something went wrong.');
  });
  return app;
}

function sendError(response: Response, status: number, code: string, message: string): void {
  response.status(status).json({ error: { code, message } });
}
