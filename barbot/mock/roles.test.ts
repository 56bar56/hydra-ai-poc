import { expect, it } from 'vitest'
import type { Role } from '../src/api/types'
import { createMockApi } from './handler'

const people: Record<Role, string> = { owner: 'dana', admin: 'omer', editor: 'noa', member: 'yossi' }

/** The roles that may make each call. The real server must give the same answers. */
const calls: [method: string, path: string, allowed: Role[], body?: object][] = [
  ['GET', '/documents', ['owner', 'admin', 'editor', 'member']],
  ['GET', '/search?q=AES', ['owner', 'admin', 'editor', 'member']],
  ['GET', '/members', ['owner', 'admin', 'editor', 'member']],
  ['DELETE', '/documents/doc-1', ['owner', 'admin', 'editor']],
  ['POST', '/documents/doc-6/retry', ['owner', 'admin', 'editor']],
  ['PUT', '/documents/doc-1/collections', ['owner', 'admin'], { collectionIds: [] }],
  ['POST', '/collections', ['owner', 'admin'], { name: 'New' }],
  ['PUT', '/models', ['owner', 'admin'], { label: 'Qwen3 4B' }],
  ['GET', '/feedback', ['owner', 'admin']],
  ['POST', '/members', ['owner', 'admin'], { email: 'new@example.org', role: 'admin' }],
  ['POST', '/members', ['owner'], { email: 'new@example.org', role: 'owner' }],
  ['PATCH', '/members/mem-4', ['owner', 'admin'], { role: 'editor' }],
  ['PATCH', '/members/mem-4', ['owner'], { role: 'owner' }],
  ['DELETE', '/members/mem-4', ['owner', 'admin']],
]

it.each(calls)('%s %s is allowed for %j', async (method, path, allowed, body) => {
  for (const [role, name] of Object.entries(people)) {
    const handle = createMockApi(Date.now, 0, { email: `${name}@example.org` })
    const { status } = await handle(new Request(`http://mock.local/api${path}`, { method, body: body && JSON.stringify(body) }))
    expect(status === 403, `${role}: ${status}`).toBe(!allowed.includes(role as Role))
  }
})

it('keeps the only Owner, and refuses everything without a workspace', async () => {
  const person = { email: 'dana@example.org' }
  const handle = createMockApi(Date.now, 0, person)
  const send = (method: string, path: string, body?: object) =>
    handle(new Request(`http://mock.local/api${path}`, { method, body: body && JSON.stringify(body) }))
  expect((await send('DELETE', '/members/mem-1')).status).toBe(409)
  expect((await send('PATCH', '/members/mem-1', { role: 'admin' })).status).toBe(409)
  person.email = 'nobody@example.org'
  expect((await (await send('GET', '/me')).json()).role).toBeNull()
  for (const path of ['/documents', '/search?q=AES', '/collections', '/members']) expect((await send('GET', path)).status).toBe(403)
})
