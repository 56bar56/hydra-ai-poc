import { beforeEach, describe, expect, it } from 'vitest'
import type { Collection, KnowledgeDocument, SearchHit, StorageInfo, UploadResult } from '../src/api/types'
import { createMockApi } from './handler'

let time: number
let handle: ReturnType<typeof createMockApi>

beforeEach(() => {
  time = Date.parse('2026-12-27T12:00:00Z')
  handle = createMockApi(() => time)
})

const call = (path: string, init?: RequestInit) => handle(new Request(`http://mock.local/api${path}`, init))
const json = async <T>(path: string): Promise<T> => (await call(path)).json()
const find = async (id: string) => (await json<KnowledgeDocument[]>('/documents')).find((d) => d.id === id)

async function upload(...files: File[]): Promise<UploadResult> {
  const body = new FormData()
  for (const file of files) body.append('files', file)
  return (await call('/documents', { method: 'POST', body })).json()
}

describe('mock API', () => {
  it('processes an uploaded file until it is ready, keeping its Hebrew name', async () => {
    const { accepted } = await upload(new File(['hello'], 'נוהל.md'))
    expect(accepted[0]).toMatchObject({ name: 'נוהל.md', type: 'md', status: 'processing' })
    time += 4000
    expect(await find(accepted[0].id)).toMatchObject({ status: 'ready', error: null })
    expect(await (await call(`/documents/${accepted[0].id}/content`)).text()).toBe('hello')
  })

  it('accepts valid files when others in the batch are rejected', async () => {
    const result = await upload(new File(['a'], 'a.exe'), new File(['b'], 'b.PDF'))
    expect(result.rejected).toEqual([{ name: 'a.exe', reason: 'unsupported_type' }])
    expect(result.accepted.map((d) => d.name)).toEqual(['b.PDF'])
  })

  it('fails a file and recovers on retry', async () => {
    const { id } = (await upload(new File(['x'], 'fail.pdf'))).accepted[0]
    time += 4000
    expect(await find(id)).toMatchObject({ status: 'failed', error: 'unreadable' })
    expect((await call(`/documents/${id}/retry`, { method: 'POST' })).status).toBe(202)
    time += 4000
    expect(await find(id)).toMatchObject({ status: 'ready', error: null })
  })

  it('removes a deleted file from the list, search and storage', async () => {
    const before = await json<StorageInfo>('/storage')
    expect(await json<SearchHit[]>('/search?q=rollback')).toHaveLength(1)
    expect((await call('/documents/doc-3', { method: 'DELETE' })).status).toBe(204)
    expect(await find('doc-3')).toBeUndefined()
    expect(await json<SearchHit[]>('/search?q=rollback')).toHaveLength(0)
    expect((await json<StorageInfo>('/storage')).usedBytes).toBeLessThan(before.usedBytes)
  })

  it('finds Hebrew passages with their location', async () => {
    const hits = await json<SearchHit[]>(`/search?q=${encodeURIComponent('מוצפן')}`)
    expect(hits).toMatchObject([{ documentId: 'doc-2', location: { kind: 'page', value: '4' } }])
  })

  it('follows the rules for collections', async () => {
    const send = (method: string, path: string, body?: unknown) => call(path, { method, body: JSON.stringify(body) })
    const members = async () =>
      Object.fromEntries((await json<Collection[]>('/collections')).map(({ id, documentIds }) => [id, documentIds]))

    const created = await send('POST', '/collections', { name: ' נהלי HR ' })
    expect(created.status).toBe(201)
    const { id } = (await created.json()) as Collection
    expect((await send('POST', '/collections', { name: 'SECURITY' })).status).toBe(409)
    expect((await send('POST', '/collections', { name: ' ' })).status).toBe(400)
    expect(await (await send('PATCH', `/collections/${id}`, { description: 'HR' })).json()).toMatchObject({
      name: 'נהלי HR',
      description: 'HR',
    })

    expect((await send('PUT', '/documents/doc-2/collections', { collectionIds: [id, 'col-1'] })).status).toBe(204)
    expect(await members()).toMatchObject({ [id]: ['doc-2'], 'col-1': expect.arrayContaining(['doc-2']), 'col-2': ['doc-1'] })

    // One unknown collection changes nothing.
    expect((await send('PUT', '/documents/doc-2/collections', { collectionIds: ['none'] })).status).toBe(404)
    expect((await members())[id]).toEqual(['doc-2'])

    await call('/documents/doc-2', { method: 'DELETE' })
    expect((await members())[id]).toEqual([])
    expect((await call(`/collections/${id}`, { method: 'DELETE' })).status).toBe(204)
    expect(Object.keys(await members())).toEqual(['col-1', 'col-2'])
  })

  it('replaces a document and takes the old text out of search', async () => {
    const replace = async (id: string, file: File) => {
      const body = new FormData()
      body.append('file', file)
      return call(`/documents/${id}/replacement`, { method: 'POST', body })
    }
    expect((await replace('doc-3', new File(['x'], 'a.exe'))).status).toBe(415)
    expect((await replace('doc-3', new File(['new'], 'new.md'))).status).toBe(202)
    expect(await find('doc-3')).toMatchObject({ name: 'Deployment Guide.docx', version: 1, replacement: { status: 'processing' } })
    expect(await json<SearchHit[]>('/search?q=rollback')).toHaveLength(1)

    time += 4000
    expect(await find('doc-3')).toMatchObject({ name: 'new.md', type: 'md', version: 2, status: 'ready', replacement: null })
    expect(await json<SearchHit[]>('/search?q=rollback')).toHaveLength(0)
    expect(await (await call('/documents/doc-3/content')).text()).toBe('new')
    expect((await replace('doc-3', new File(['new'], 'again.md'))).status).toBe(409)

    // A cancelled version is never used.
    await replace('doc-3', new File(['newer'], 'newer.md'))
    expect((await call('/documents/doc-3/replacement', { method: 'DELETE' })).status).toBe(204)
    time += 4000
    expect(await find('doc-3')).toMatchObject({ name: 'new.md', version: 2, replacement: null })

    // A failed document has no version to keep.
    await replace('doc-6', new File(['open'], 'open.pdf'))
    expect(await find('doc-6')).toMatchObject({ name: 'open.pdf', status: 'processing', version: 1, replacement: null })
  })
})
