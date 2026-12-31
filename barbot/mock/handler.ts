import {
  type AnswerFeedback,
  type ChatRequest,
  type Collection,
  type CollectionDetails,
  documentTypeOf,
  type DocumentType,
  MAX_COLLECTION_DESCRIPTION,
  MAX_COLLECTION_NAME,
  MAX_EMAIL,
  MAX_FILE_BYTES,
  type Me,
  type Member,
  type NewMember,
  ROLES,
  type ModelErrorCode,
  type ModelList,
  type KnowledgeDocument,
  type Passage,
  type SavedFeedback,
  type SearchHit,
  type StorageInfo,
  type TokenUsage,
  type UploadResult,
} from '../src/api/types.ts'
import { allows, type Permission } from '../src/roles.ts'
import { answerQuestion, streamEvents } from './chat.ts'
import { seedCollections, seedDocuments, seedMembers, seedPassages } from './seed.ts'

const PROCESSING_MS = 4000
const TOTAL_BYTES = 10 * 1024 ** 3

interface Entry {
  document: KnowledgeDocument
  content: Blob
  /** When processing finishes, or null when it is not running. */
  doneAt: number | null
  /** A new version that is processing. */
  next: { file: File; type: DocumentType; doneAt: number } | null
}

const empty = (status: number) => new Response(null, { status })

/** What a role needs for a call, or null when everyone in the workspace may make it. */
function permissionFor(method: string, resource: string, action?: string): Permission | null {
  if (resource === 'feedback') return method === 'GET' ? 'manage' : null // other people's questions
  if (method === 'GET' || method === 'HEAD') return null
  if (resource === 'documents') return action === 'collections' ? 'manage' : 'documents'
  return resource === 'collections' || resource === 'models' || resource === 'members' ? 'manage' : null
}

/**
 * An in-memory backend. A file with "fail" in its name fails processing the first time.
 * Change `person.email` to log in as someone else.
 */
export function createMockApi(now: () => number = Date.now, chatDelayMs = 40, person = { email: 'dana@example.org' }) {
  const entries = new Map<string, Entry>(
    seedDocuments.map((document) => [
      document.id,
      {
        document: { warnings: [], ...document, version: 1, versionUploadedAt: document.uploadedAt, replacement: null },
        content: new Blob([`Mock content of ${document.name}`]),
        doneAt: null,
        next: null,
      },
    ]),
  )
  const collections = new Map<string, Collection>(
    seedCollections.map((collection) => [collection.id, structuredClone(collection)]),
  )
  let nextCollectionId = collections.size + 1
  let members = structuredClone(seedMembers)
  let nextMemberId = members.length + 1
  const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const myRole = () => members.find(({ email }) => sameEmail(email, person.email))?.role ?? null
  const feedback = new Map<string, SavedFeedback>()
  const failOnce = new Set<string>()
  let nextId = entries.size + 1
  let usedTokens = 742_000
  const models: ModelList = { current: 'Qwen3 4B', local: ['Qwen3 4B', 'Offline model'], online: ['Claude'], canLimitDocuments: true }

  function settleProcessing() {
    for (const [id, entry] of entries) {
      if (entry.next && now() >= entry.next.doneAt) finishReplacement(entry, entry.next)
      if (entry.doneAt === null || now() < entry.doneAt) continue
      const fails = failOnce.delete(id)
      entry.document.status = fails ? 'failed' : 'ready'
      entry.document.error = fails ? 'unreadable' : null
      entry.doneAt = null
    }
  }

  /** A new version with "fail" in its name never works. */
  function finishReplacement(entry: Entry, { file, type }: NonNullable<Entry['next']>) {
    const { document } = entry
    entry.next = null
    if (file.name.toLowerCase().includes('fail')) {
      document.replacement = { name: file.name, status: 'failed', error: 'unreadable' }
      return
    }
    entry.content = file
    Object.assign(document, {
      name: file.name,
      type,
      sizeBytes: file.size,
      version: document.version! + 1,
      versionUploadedAt: new Date(now()).toISOString(),
      replacement: null,
      warnings: [],
    })
  }

  async function replace(request: Request, entry: Entry): Promise<Response> {
    const file = (await request.formData()).get('file')
    if (!(file instanceof File)) return refuse(400, 'INVALID_INPUT')
    const type = documentTypeOf(file.name)
    if (!type) return refuse(415, 'UNSUPPORTED_TYPE')
    if (file.size > MAX_FILE_BYTES) return refuse(413, 'FILE_TOO_LARGE')
    const { document } = entry
    const doneAt = now() + PROCESSING_MS
    if (document.status === 'ready') {
      if ((await file.text()) === (await entry.content.text())) return refuse(409, 'SAME_CONTENT')
      entry.next = { file, type, doneAt }
      document.replacement = { name: file.name, status: 'processing', error: null }
    } else {
      // There is no working version to keep, so the new file takes its place at once.
      entry.content = file
      entry.doneAt = doneAt
      Object.assign(document, { name: file.name, type, sizeBytes: file.size, status: 'processing', error: null })
    }
    return Response.json(document, { status: 202 })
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
          version: 1,
          versionUploadedAt: new Date(now()).toISOString(),
          replacement: null,
          warnings: [],
        }
        entries.set(id, { document, content: file, doneAt: now() + PROCESSING_MS, next: null })
        if (file.name.toLowerCase().includes('fail')) failOnce.add(id)
        result.accepted.push(document)
      }
    }
    return Response.json(result, { status: 202 })
  }

  function search(query: string, documentIds?: string[]): SearchHit[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return seedPassages
      .filter(({ documentId }) => !documentIds || documentIds.includes(documentId))
      .flatMap((passage) => {
        const document = entries.get(passage.documentId)?.document
        if (document?.status !== 'ready' || document.version !== 1) return [] // the sample text is from version 1
        const text = `${document.name} ${passage.text}`.toLowerCase()
        const matches = words.filter((word) => text.includes(word)).length
        return matches ? [{ ...passage, documentName: document.name, score: matches / words.length }] : []
      })
      .sort((a, b) => b.score - a.score)
  }

  async function chat(request: Request): Promise<Response> {
    const { messages, documentIds } = (await request.json()) as ChatRequest
    const events = answerQuestion(messages.at(-1)?.content ?? '', (query) => search(query, documentIds))
    return streamEvents(events, chatDelayMs, (event) => {
      if (event.type === 'done') usedTokens += event.inputTokens + event.outputTokens
    })
  }

  /** The key "wrong" is refused, and "Offline model" never answers. */
  async function changeModel(request: Request): Promise<Response> {
    const { label, apiKey } = (await request.json()) as { label: string; apiKey?: string }
    const refuseModel = (code: ModelErrorCode) => refuse(422, code)
    if (![...models.local, ...models.online].includes(label)) return refuseModel('model_not_found')
    if (label === 'Offline model') return refuseModel('unreachable')
    if (models.online.includes(label) && (!apiKey || apiKey === 'wrong')) return refuseModel('invalid_key')
    models.current = label
    return Response.json(models)
  }

  async function passages({ document, content }: Entry): Promise<Passage[]> {
    const seeded = seedPassages.filter((passage) => passage.documentId === document.id && document.version === 1)
    if (seeded.length) return seeded.map(({ location, text }) => ({ location, text }))
    const text =
      document.type === 'md' ? await content.text() : 'The mock API does not extract text from uploaded files of this type.'
    return [{ location: { kind: 'section', value: document.name }, text }]
  }

  const refuse = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status })

  /** The new details of a collection, or the response that refuses them. */
  async function readDetails(request: Request, current?: Collection): Promise<CollectionDetails | Response> {
    const body = (await request.json()) as Partial<CollectionDetails>
    const name = (body.name ?? current?.name ?? '').trim()
    const description = (body.description ?? current?.description ?? '').trim()
    if (!name || name.length > MAX_COLLECTION_NAME || description.length > MAX_COLLECTION_DESCRIPTION) {
      return refuse(400, 'INVALID_INPUT')
    }
    const taken = [...collections.values()].some(
      (other) => other !== current && other.name.toLowerCase() === name.toLowerCase(),
    )
    return taken ? refuse(409, 'COLLECTION_EXISTS') : { name, description }
  }

  async function collectionRoute(request: Request, id?: string): Promise<Response> {
    if (!id) {
      if (request.method === 'GET') {
        return Response.json([...collections.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
      }
      if (request.method !== 'POST') return empty(405)
      const details = await readDetails(request)
      if (details instanceof Response) return details
      const collection: Collection = {
        id: `col-${nextCollectionId++}`,
        ...details,
        documentIds: [],
        createdAt: new Date(now()).toISOString(),
      }
      collections.set(collection.id, collection)
      return Response.json(collection, { status: 201 })
    }

    const collection = collections.get(id)
    if (!collection) return refuse(404, 'COLLECTION_NOT_FOUND')
    if (request.method === 'DELETE') {
      collections.delete(id)
      return empty(204)
    }
    if (request.method !== 'PATCH') return empty(405)
    const details = await readDetails(request, collection)
    return details instanceof Response ? details : Response.json(Object.assign(collection, details))
  }

  async function memberRoute(request: Request, id?: string): Promise<Response> {
    const { method } = request
    const show = (member: (typeof members)[number]): Member => ({ ...member, isMe: sameEmail(member.email, person.email) })
    if (!id && method === 'GET') return Response.json(members.map(show))

    const { email = '', role } = method === 'DELETE' ? {} : ((await request.json()) as Partial<NewMember>)
    if (method !== 'DELETE' && !ROLES.some((known) => known === role)) return refuse(400, 'INVALID_INPUT')
    if (role === 'owner' && !allows(myRole(), 'owners')) return refuse(403, 'NOT_ALLOWED')

    if (!id) {
      if (method !== 'POST') return empty(405)
      const address = email.trim()
      if (!/^[^\s@]+@[^\s@]+$/.test(address) || address.length > MAX_EMAIL) return refuse(400, 'INVALID_INPUT')
      if (members.some((member) => sameEmail(member.email, address))) return refuse(409, 'MEMBER_EXISTS')
      const added = { id: `mem-${nextMemberId++}`, email: address, name: null, role: role! }
      members.push(added)
      return Response.json(show(added), { status: 201 })
    }

    const member = members.find((candidate) => candidate.id === id)
    if (!member) return refuse(404, 'MEMBER_NOT_FOUND')
    if (method !== 'PATCH' && method !== 'DELETE') return empty(405)
    if (member.role === 'owner') {
      if (!allows(myRole(), 'owners')) return refuse(403, 'NOT_ALLOWED')
      const others = members.some((other) => other !== member && other.role === 'owner')
      if (!others && role !== 'owner') return refuse(409, 'LAST_OWNER')
    }
    if (method === 'DELETE') {
      members = members.filter((other) => other !== member)
      return empty(204)
    }
    member.role = role!
    return Response.json(show(member))
  }

  async function setCollections(request: Request, documentId: string): Promise<Response> {
    const { collectionIds } = (await request.json()) as { collectionIds: string[] }
    if (!collectionIds.every((id) => collections.has(id))) return refuse(404, 'COLLECTION_NOT_FOUND')
    for (const collection of collections.values()) {
      collection.documentIds = collection.documentIds.filter((id) => id !== documentId)
      if (collectionIds.includes(collection.id)) collection.documentIds.push(documentId)
    }
    return empty(204)
  }

  async function documentRoute(request: Request, id: string, action?: string): Promise<Response> {
    const { method } = request
    const entry = entries.get(id)
    if (!entry) return empty(404)
    const { document } = entry

    if (method === 'DELETE' && !action) {
      entries.delete(id)
      failOnce.delete(id)
      for (const collection of collections.values()) {
        collection.documentIds = collection.documentIds.filter((documentId) => documentId !== id)
      }
      return empty(204)
    }
    if (method === 'PUT' && action === 'collections') return setCollections(request, id)
    if (method === 'POST' && action === 'replacement') return replace(request, entry)
    if (method === 'DELETE' && action === 'replacement') {
      entry.next = null
      document.replacement = null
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

    const role = myRole()
    if (resource !== 'me' && resource !== 'logout') {
      if (role === null) return refuse(403, 'NO_WORKSPACE')
      const permission = permissionFor(request.method, resource, action)
      if (permission && !allows(role, permission)) return refuse(403, 'NOT_ALLOWED')
    }

    if (resource === 'documents') {
      if (id) return documentRoute(request, decodeURIComponent(id), action)
      if (request.method === 'POST') return upload(request)
      if (request.method === 'GET') {
        const documents = [...entries.values()].map((entry) => entry.document)
        return Response.json(documents.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)))
      }
      return empty(405)
    }

    if (resource === 'collections' && !action) {
      return collectionRoute(request, id && decodeURIComponent(id))
    }
    if (resource === 'members' && !action) return memberRoute(request, id && decodeURIComponent(id))
    if (resource === 'feedback' && !action) {
      if (!id) return request.method === 'GET' ? Response.json([...feedback.values()].reverse()) : empty(405)
      const before = feedback.delete(id)
      if (request.method === 'DELETE') return empty(before ? 204 : 404)
      if (request.method !== 'PUT') return empty(405)
      feedback.set(id, { ...((await request.json()) as AnswerFeedback), id, savedAt: new Date(now()).toISOString() })
      return empty(204)
    }
    if (resource === 'chat' && request.method === 'POST' && !id) return chat(request)
    if (resource === 'models' && request.method === 'PUT' && !id) return changeModel(request)
    if (resource === 'logout' && request.method === 'POST' && !id) return empty(204)
    if (request.method !== 'GET' || id) return empty(404)
    if (resource === 'me') {
      const index = seedMembers.findIndex(({ email }) => sameEmail(email, person.email))
      return Response.json({
        id: `p-${index + 1}`,
        name: seedMembers[index]?.name ?? person.email,
        email: person.email,
        canLogOut: true,
        role,
      } satisfies Me)
    }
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
