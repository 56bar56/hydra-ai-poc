import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { createMockApi } from './handler.ts'

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk)
  const headers = new Headers()
  if (req.headers['content-type']) headers.set('content-type', req.headers['content-type'])
  return new Request(new URL(req.url ?? '/', 'http://mock.local'), {
    method: req.method,
    headers,
    body: chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
  })
}

async function send(response: Response, res: ServerResponse) {
  res.statusCode = response.status
  response.headers.forEach((value, name) => res.setHeader(name, value))
  res.end(Buffer.from(await response.arrayBuffer()))
}

/** Serves the mock API from the dev server, so the UI makes real HTTP requests. */
export function mockApiPlugin(): Plugin {
  const handle = createMockApi()
  return {
    name: 'barbot-mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        toRequest(req)
          .then(handle)
          .then((response) => send(response, res))
          .catch(next)
      })
    },
  }
}
