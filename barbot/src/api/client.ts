import { readServerEvents } from './serverEvents'
import type { AnswerFeedback, ChatEvent, ChatRequest, Collection, CollectionDetails, KnowledgeDocument, Me, Member, ModelErrorCode, ModelList, NewMember, Passage, Role, SearchHit, StorageInfo, TokenUsage, UploadResult } from './types'

/** The most that the server returns. */
export const MAX_SEARCH_RESULTS = 20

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

/**
 * Sends "ended" when a call is refused because nobody is logged in, and "forbidden" when the role does not allow it.
 * The detail of "forbidden" is true when the user tried to change something.
 */
export const loginEvents = new EventTarget()

function noticeRefusal(status: number, path: string, method = 'GET') {
  if (status === 401) loginEvents.dispatchEvent(new Event('ended'))
  // "forbidden" makes the UI ask /me again, so /me itself must not send it.
  if (status === 403 && path !== '/me') {
    loginEvents.dispatchEvent(new CustomEvent('forbidden', { detail: method !== 'GET' && method !== 'HEAD' }))
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`/api${path}`, init)
  noticeRefusal(response.status, path, init?.method)
  if (!response.ok) throw new ApiError(response.status)
  return response
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await request(path, { signal })).json()
}

const documentPath = (id: string) => `/documents/${encodeURIComponent(id)}`
const memberPath = (id: string) => `/members/${encodeURIComponent(id)}`
const collectionPath = (id: string) => `/collections/${encodeURIComponent(id)}`

const withJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

/** Uses XMLHttpRequest because fetch cannot report upload progress. */
function sendFile<T>(path: string, field: string, file: File, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const body = new FormData()
    body.append(field, file)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api${path}`)
    xhr.responseType = 'json'
    xhr.upload.onprogress = ({ loaded, total }) => onProgress(total ? loaded / total : 0)
    xhr.onload = () => {
      noticeRefusal(xhr.status, path, 'POST')
      if (xhr.status === 202 && xhr.response) resolve(xhr.response)
      else reject(new ApiError(xhr.status))
    }
    xhr.onerror = () => reject(new ApiError(0))
    xhr.send(body)
  })
}

export const api = {
  getMe: (signal?: AbortSignal) => getJson<Me>('/me', signal),

  /** Ends the login in the login system. The login proxy must still forget it, see leave() in login.tsx. */
  async logOut(): Promise<void> {
    await request('/logout', { method: 'POST' })
  },

  listMembers: (signal?: AbortSignal) => getJson<Member[]>('/members', signal),

  /** Sends nothing to the person. They get in the next time they log in with this address. */
  async addMember(member: NewMember): Promise<Member> {
    return (await request('/members', withJson('POST', member))).json()
  },

  async changeRole(id: string, role: Role): Promise<Member> {
    return (await request(memberPath(id), withJson('PATCH', { role }))).json()
  },

  async removeMember(id: string): Promise<void> {
    await request(memberPath(id), { method: 'DELETE' })
  },

  listDocuments: (signal?: AbortSignal) => getJson<KnowledgeDocument[]>('/documents', signal),

  uploadDocument: (file: File, onProgress: (fraction: number) => void) =>
    sendFile<UploadResult>('/documents', 'files', file, onProgress),

  /** Uploads a new version of a document. The old one stays in use until the new one is ready. */
  replaceDocument: (id: string, file: File, onProgress: (fraction: number) => void) =>
    sendFile<KnowledgeDocument>(`${documentPath(id)}/replacement`, 'file', file, onProgress),

  /** Stops a new version that is processing, or forgets one that failed. */
  async cancelReplacement(id: string): Promise<void> {
    await request(`${documentPath(id)}/replacement`, { method: 'DELETE' })
  },

  async deleteDocument(id: string): Promise<void> {
    await request(documentPath(id), { method: 'DELETE' })
  },

  async retryDocument(id: string): Promise<KnowledgeDocument> {
    return (await request(`${documentPath(id)}/retry`, { method: 'POST' })).json()
  },

  getPassages: (id: string, signal?: AbortSignal) => getJson<Passage[]>(`${documentPath(id)}/passages`, signal),

  /** Rejects with status 410 if the document is there but its original file is gone. */
  async checkOriginal(id: string): Promise<void> {
    await request(`${documentPath(id)}/content`, { method: 'HEAD' })
  },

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
  async chat(question: ChatRequest, onEvent: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
    const response = await request('/chat', { ...withJson('POST', question), signal })
    for await (const { event, data } of readServerEvents(response.body!, signal)) {
      if (event !== 'delta' && event !== 'citation' && event !== 'done' && event !== 'error') continue
      onEvent({ ...JSON.parse(data), type: event })
      if (event === 'done' || event === 'error') return
    }
    if (!signal.aborted) throw new ApiError(0)
  },

  search: (query: string, signal?: AbortSignal) =>
    getJson<SearchHit[]>(`/search?q=${encodeURIComponent(query)}&limit=${MAX_SEARCH_RESULTS}`, signal),

  listModels: (signal?: AbortSignal) => getJson<ModelList>('/models', signal),

  async changeModel(label: string, apiKey?: string): Promise<ModelList> {
    const response = await fetch('/api/models', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label, apiKey }),
    })
    noticeRefusal(response.status, '/models', 'PUT')
    if (response.status === 422) throw new ModelError((await response.json()).error.code)
    if (!response.ok) throw new ApiError(response.status)
    return response.json()
  },

  /** Saves the rating of an answer, or replaces it. The caller makes the ID, a UUID, once for each answer. */
  async saveFeedback(id: string, feedback: AnswerFeedback): Promise<void> {
    await request(`/feedback/${id}`, withJson('PUT', feedback))
  },

  /** Works also when there is no such feedback, for example after the server lost it in a restart. */
  async deleteFeedback(id: string): Promise<void> {
    try {
      await request(`/feedback/${id}`, { method: 'DELETE' })
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 404)) throw failure
    }
  },

  getUsage: (signal?: AbortSignal) => getJson<TokenUsage>('/usage', signal),

  getStorage: (signal?: AbortSignal) => getJson<StorageInfo>('/storage', signal),
}
