import { readServerEvents } from './serverEvents'
import type { ChatEvent, ChatTurn, Collection, CollectionDetails, KnowledgeDocument, ModelErrorCode, ModelList, Passage, SearchHit, StorageInfo, TokenUsage, UploadResult } from './types'

export class ApiError extends Error {
  constructor(public readonly status: number) {
    super(`API request failed with status ${status}`)
  }
}

/** The new model does not work, so the old one is still used. */
export class ModelError extends Error {
  constructor(public readonly code: ModelErrorCode) {
    super(code)
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`/api${path}`, init)
  if (!response.ok) throw new ApiError(response.status)
  return response
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await request(path, { signal })).json()
}

const documentPath = (id: string) => `/documents/${encodeURIComponent(id)}`
const collectionPath = (id: string) => `/collections/${encodeURIComponent(id)}`

const withJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

export const api = {
  listDocuments: (signal?: AbortSignal) => getJson<KnowledgeDocument[]>('/documents', signal),

  /** Uses XMLHttpRequest because fetch cannot report upload progress. */
  uploadDocument(file: File, onProgress: (fraction: number) => void): Promise<UploadResult> {
    return new Promise((resolve, reject) => {
      const body = new FormData()
      body.append('files', file)
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/documents')
      xhr.responseType = 'json'
      xhr.upload.onprogress = ({ loaded, total }) => onProgress(total ? loaded / total : 0)
      xhr.onload = () =>
        xhr.status === 202 && xhr.response ? resolve(xhr.response) : reject(new ApiError(xhr.status))
      xhr.onerror = () => reject(new ApiError(0))
      xhr.send(body)
    })
  },

  async deleteDocument(id: string): Promise<void> {
    await request(documentPath(id), { method: 'DELETE' })
  },

  async retryDocument(id: string): Promise<KnowledgeDocument> {
    return (await request(`${documentPath(id)}/retry`, { method: 'POST' })).json()
  },

  getPassages: (id: string, signal?: AbortSignal) => getJson<Passage[]>(`${documentPath(id)}/passages`, signal),

  documentContentUrl: (id: string) => `/api${documentPath(id)}/content`,

  listCollections: (signal?: AbortSignal) => getJson<Collection[]>('/collections', signal),

  async createCollection(details: CollectionDetails): Promise<Collection> {
    return (await request('/collections', withJson('POST', details))).json()
  },

  async updateCollection(id: string, details: CollectionDetails): Promise<Collection> {
    return (await request(collectionPath(id), withJson('PATCH', details))).json()
  },

  async deleteCollection(id: string): Promise<void> {
    await request(collectionPath(id), { method: 'DELETE' })
  },

  /** Puts the document in exactly these collections. */
  async setDocumentCollections(documentId: string, collectionIds: string[]): Promise<void> {
    await request(`${documentPath(documentId)}/collections`, withJson('PUT', { collectionIds }))
  },

  /** Resolves when the answer ends or `signal` aborts. Rejects if the stream breaks off early. */
  async chat(messages: ChatTurn[], onEvent: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
    const response = await request('/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages }),
      signal,
    })
    for await (const { event, data } of readServerEvents(response.body!, signal)) {
      if (event !== 'delta' && event !== 'citation' && event !== 'done' && event !== 'error') continue
      onEvent({ ...JSON.parse(data), type: event })
      if (event === 'done' || event === 'error') return
    }
    if (!signal.aborted) throw new ApiError(0)
  },

  search: (query: string, signal?: AbortSignal) =>
    getJson<SearchHit[]>(`/search?q=${encodeURIComponent(query)}`, signal),

  listModels: (signal?: AbortSignal) => getJson<ModelList>('/models', signal),

  async changeModel(label: string, apiKey?: string): Promise<ModelList> {
    const response = await fetch('/api/models', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label, apiKey }),
    })
    if (response.status === 422) throw new ModelError((await response.json()).error.code)
    if (!response.ok) throw new ApiError(response.status)
    return response.json()
  },

  getUsage: (signal?: AbortSignal) => getJson<TokenUsage>('/usage', signal),

  getStorage: (signal?: AbortSignal) => getJson<StorageInfo>('/storage', signal),
}
