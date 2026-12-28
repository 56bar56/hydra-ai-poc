import {
  type ChatTurn,
  documentTypeOf,
  MAX_FILE_BYTES,
  type ModelErrorCode,
  type ModelList,
  type KnowledgeDocument,
  type Passage,
  type SearchHit,
  type StorageInfo,
  type TokenUsage,
  type UploadResult,
} from '../src/api/types.ts'
import { answerQuestion, streamEvents } from './chat.ts'
import { seedDocuments, seedPassages } from './seed.ts'

const PROCESSING_MS = 4000
const TOTAL_BYTES = 10 * 1024 ** 3

interface Entry {
  document: KnowledgeDocument
  content: Blob
  /** When processing finishes, or null when it is not running. */
  doneAt: number | null
}

const empty = (status: number) => new Response(null, { status })

/** An in-memory backend. A file with "fail" in its name fails processing the first time. */
export function createMockApi(now: () => number = Date.now, chatDelayMs = 40) {
  const entries = new Map<string, Entry>(
    seedDocuments.map((document) => [
      document.id,
      { document: { ...document }, content: new Blob([`Mock content of ${document.name}`]), doneAt: null },
    ]),
  )
  const failOnce = new Set<string>()
  let nextId = entries.size + 1
  let usedTokens = 742_000
  const models: ModelList = { current: 'Qwen3 4B', local: ['Qwen3 4B', 'Offline model'], online: ['Claude'] }

  function settleProcessing() {
    for (const [id, entry] of entries) {
      if (entry.doneAt === null || now() < entry.doneAt) continue
      const fails = failOnce.delete(id)
      entry.document.status = fails ? 'failed' : 'ready'
      entry.document.error = fails ? 'unreadable' : null
      entry.doneAt = null
    }
  }

  async function upload(request: Request): Promise<Response> {
    const files = (await request.formData()).getAll('files').filter((value) => value instanceof File)
    if (files.length === 0) return empty(400)

    const result: UploadResult = { accepted: [], rejected: [] }
    for (const file of files) {
      const type = documentTypeOf(file.name)
      if (!type) {
        result.rejected.push({ name: file.name, reason: 'unsupported_type' })
      } else if (file.size > MAX_FILE_BYTES) {
        result.rejected.push({ name: file.name, reason: 'too_large' })
      } else {
        const id = `doc-${nextId++}`
        const document: KnowledgeDocument = {
          id,
          name: file.name,
          type,
          sizeBytes: file.size,
          status: 'processing',
          error: null,
          uploadedAt: new Date(now()).toISOString(),
        }
        entries.set(id, { document, content: file, doneAt: now() + PROCESSING_MS })
        if (file.name.toLowerCase().includes('fail')) failOnce.add(id)
        result.accepted.push(document)
      }
    }
    return Response.json(result, { status: 202 })
  }

  function search(query: string): SearchHit[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return seedPassages
      .flatMap((passage) => {
        const document = entries.get(passage.documentId)?.document
        if (document?.status !== 'ready') return []
        const text = `${document.name} ${passage.text}`.toLowerCase()
        const matches = words.filter((word) => text.includes(word)).length
        return matches ? [{ ...passage, documentName: document.name, score: matches / words.length }] : []
      })
      .sort((a, b) => b.score - a.score)
  }

  async function chat(request: Request): Promise<Response> {
    const { messages } = (await request.json()) as { messages: ChatTurn[] }
    const events = answerQuestion(messages.at(-1)?.content ?? '', search)
    return streamEvents(events, chatDelayMs, (event) => {
      if (event.type === 'done') usedTokens += event.inputTokens + event.outputTokens
    })
  }

  /** The key "wrong" is refused, and "Offline model" never answers. */
  async function changeModel(request: Request): Promise<Response> {
    const { label, apiKey } = (await request.json()) as { label: string; apiKey?: string }
    const refuse = (code: ModelErrorCode) => Response.json({ error: { code, message: code } }, { status: 422 })
    if (![...models.local, ...models.online].includes(label)) return refuse('model_not_found')
    if (label === 'Offline model') return refuse('unreachable')
    if (models.online.includes(label) && (!apiKey || apiKey === 'wrong')) return refuse('invalid_key')
    models.current = label
    return Response.json(models)
  }

  async function passages({ document, content }: Entry): Promise<Passage[]> {
    const seeded = seedPassages.filter((passage) => passage.documentId === document.id)
    if (seeded.length) return seeded.map(({ location, text }) => ({ location, text }))
    const text =
      document.type === 'md' ? await content.text() : 'The mock API does not extract text from uploaded files of this type.'
    return [{ location: { kind: 'section', value: document.name }, text }]
  }

  async function documentRoute(method: string, id: string, action?: string): Promise<Response> {
    const entry = entries.get(id)
    if (!entry) return empty(404)
    const { document } = entry

    if (method === 'DELETE' && !action) {
      entries.delete(id)
      failOnce.delete(id)
      return empty(204)
    }
    if (method === 'POST' && action === 'retry') {
      if (document.status !== 'failed') return empty(409)
      document.status = 'processing'
      document.error = null
      entry.doneAt = now() + PROCESSING_MS
      return Response.json(document, { status: 202 })
    }
    if (method === 'GET' && action === 'passages') {
      return document.status === 'ready' ? Response.json(await passages(entry)) : empty(409)
    }
    if ((method === 'GET' || method === 'HEAD') && action === 'content') {
      return new Response(method === 'HEAD' ? null : entry.content, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(document.name)}`,
        },
      })
    }
    return empty(405)
  }

  return async function handle(request: Request): Promise<Response> {
    settleProcessing()
    const url = new URL(request.url)
    const [, , resource, id, action, ...rest] = url.pathname.split('/')
    if (rest.length) return empty(404)

    if (resource === 'documents') {
      if (id) return documentRoute(request.method, decodeURIComponent(id), action)
      if (request.method === 'POST') return upload(request)
      if (request.method === 'GET') {
        const documents = [...entries.values()].map((entry) => entry.document)
        return Response.json(documents.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)))
      }
      return empty(405)
    }

    if (resource === 'chat' && request.method === 'POST' && !id) return chat(request)
    if (resource === 'models' && request.method === 'PUT' && !id) return changeModel(request)
    if (request.method !== 'GET' || id) return empty(404)
    if (resource === 'models') return Response.json(models)
    if (resource === 'search') return Response.json(search(url.searchParams.get('q') ?? ''))
    if (resource === 'usage') {
      return Response.json({ usedTokens, limitTokens: 1_000_000 } satisfies TokenUsage)
    }
    if (resource === 'storage') {
      const usedBytes = [...entries.values()].reduce((sum, entry) => sum + entry.document.sizeBytes, 0)
      return Response.json({ usedBytes, totalBytes: TOTAL_BYTES } satisfies StorageInfo)
    }
    return empty(404)
  }
}
