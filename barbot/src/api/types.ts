// The contract between the UI and the backend. The MCP server and the test backend in mock/ implement it.

export const DOCUMENT_TYPES = ['pdf', 'docx', 'pptx', 'xlsx', 'md'] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]
export const MAX_FILE_BYTES = 50 * 1024 * 1024

export function documentTypeOf(fileName: string): DocumentType | undefined {
  const extension = fileName.split('.').pop()?.toLowerCase()
  return DOCUMENT_TYPES.find((type) => type === extension)
}

export type DocumentStatus = 'uploading' | 'processing' | 'ready' | 'failed'
export type DocumentError = 'password_protected' | 'unreadable' | 'internal'

/** A new version of a document that is not in use yet. Until it is ready, the old version stays in use. */
export interface Replacement {
  /** The name of the new file. */
  name: string
  status: 'processing' | 'failed'
  /** Set only when status is "failed". */
  error: DocumentError | null
}

export type WarningCode = 'unread_pictures' | 'no_text' | 'formulas_left_out' | 'encoding_guessed' | 'other'

/** Something the user should know about a document that is ready. It is not an error. */
export interface DocumentWarning {
  code: WarningCode
  /** In English. The UI shows it only for "other". */
  message: string
  /** How many pictures, pages or formulas it is about. */
  count: number
  /** Where they are, in the order of the document. Empty when that is not known. */
  locations: SourceLocation[]
}

export interface KnowledgeDocument {
  id: string
  name: string
  /** Users upload a DocumentType. The assistant can also add text and code files. */
  type: DocumentType | 'txt' | 'code'
  sizeBytes: number
  status: DocumentStatus
  /** Set only when status is "failed". */
  error: DocumentError | null
  /** When the first version was uploaded. ISO 8601 */
  uploadedAt: string
  /** The version in use, from 1. Missing when the server cannot replace documents. */
  version?: number
  /** When the version in use was uploaded. ISO 8601 */
  versionUploadedAt?: string
  /** null or missing when no new version is waiting. */
  replacement?: Replacement | null
  /** About the version in use. Missing when the server does not send warnings. */
  warnings?: DocumentWarning[]
}

export const MAX_COLLECTION_NAME = 60
export const MAX_COLLECTION_DESCRIPTION = 200

/** What a user can write about a collection. */
export interface CollectionDetails {
  /** Unique, ignoring upper and lower case. 1 to MAX_COLLECTION_NAME characters. */
  name: string
  /** May be empty. Up to MAX_COLLECTION_DESCRIPTION characters. */
  description: string
}

/** A named group of documents. A document can be in several collections, or in none. */
export interface Collection extends CollectionDetails {
  id: string
  /** Each document at most once, with any status. Deleted documents are not listed. */
  documentIds: string[]
  /** ISO 8601 */
  createdAt: string
}

export type RejectReason = 'unsupported_type' | 'too_large'

export interface UploadResult {
  accepted: KnowledgeDocument[]
  rejected: { name: string; reason: RejectReason }[]
}

export interface SourceLocation {
  kind: 'page' | 'slide' | 'sheet' | 'section' | 'lines'
  /** Page or slide number, sheet name, heading path such as "Travel > Overview", or line numbers such as "1-20". */
  value: string
}

/** A piece of a document's extracted text. */
export interface Passage {
  location: SourceLocation
  /**
   * A table in it has the form of a Markdown table: a row such as `| Plan | Price |`, then `|---|---|`, then the
   * other rows. The cells of the first row are empty when the header is not known. A | in a cell is `\|`, and a row
   * can have fewer or more cells than the first one. The first column is the one that is read first, so it is on the
   * right in a Hebrew table. A long table can be in several search results, and each of them has the header, or its first columns.
   */
  text: string
}

export interface SearchHit extends Passage {
  documentId: string
  documentName: string
  /** 0 to 1, higher is more relevant. */
  score: number
}

/** One earlier or current message, as sent to the model. */
export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatRequest {
  /** Earlier turns, then the question. */
  messages: ChatTurn[]
  /**
   * Answer only from these documents. Missing means all documents, and unknown IDs are ignored.
   * The UI sends it only when ModelList.canLimitDocuments is true.
   */
  documentIds?: string[]
}

export interface Citation {
  /** Matches a marker such as [1] in the answer. */
  number: number
  documentId: string
  documentName: string
  location: SourceLocation
  /** The text around the quote, as returned by search. */
  passage: string
  /** The exact words from the passage that support the claim. */
  quote: string
}

export type ChatErrorCode = 'model_unavailable' | 'internal'

/** The `type` is the event name in the stream. The rest is its JSON data. */
export type ChatEvent =
  | { type: 'delta'; text: string }
  | ({ type: 'citation' } & Citation)
  | { type: 'done'; found: boolean; inputTokens: number; outputTokens: number }
  | { type: 'error'; code: ChatErrorCode }

export const FEEDBACK_REASONS = ['incorrect', 'wrong_source', 'incomplete', 'other'] as const
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number]
export const MAX_FEEDBACK_COMMENT = 1000

/** What the user thinks of an answer. */
export interface Rating {
  rating: 'up' | 'down'
  /** Only for "down", and optional there. */
  reason: FeedbackReason | null
  /** May be empty. */
  comment: string
}

/** A rating with everything needed to look into it later. Chats are not saved, so this is the only copy. */
export interface AnswerFeedback extends Rating {
  question: string
  answer: string
  sources: Pick<Citation, 'documentId' | 'documentName' | 'location'>[]
  /** The model's label, or null when it is not known. */
  model: string | null
}

export interface SavedFeedback extends AnswerFeedback {
  id: string
  /** When it was last saved. ISO 8601 */
  savedAt: string
}

/** From most to least. What each one may do is in roles.ts. */
export const ROLES = ['owner', 'admin', 'editor', 'member'] as const
export type Role = (typeof ROLES)[number]
export const MAX_EMAIL = 254

export interface NewMember {
  /** The address that the person logs in with. Upper and lower case are the same. */
  email: string
  role: Role
}

/** Someone who belongs to the workspace. */
export interface Member extends NewMember {
  id: string
  /** null until the person logs in for the first time. */
  name: string | null
  /** True for the person who asks. */
  isMe: boolean
}

/** The person who is logged in. */
export interface Me {
  /** Never changes. */
  id: string
  name: string
  email: string | null
  /** False on a developer's computer, where there is no login. */
  canLogOut: boolean
  /** null when the person belongs to no workspace. Missing when the server has no roles: then everyone may do everything. */
  role?: Role | null
}

export interface TokenUsage {
  usedTokens: number
  /** null when no limit is configured. */
  limitTokens: number | null
}

export interface StorageInfo {
  usedBytes: number
  totalBytes: number
}

/** The models the user can choose from, by the name to show. */
export interface ModelList {
  current: string
  /** They run on the user's computer or network. The first one is built in, so there is always one. */
  local: string[]
  /** They need an API key. Questions and file text are sent to their provider. */
  online: string[]
  /** True when the server obeys ChatRequest.documentIds. Without it, the UI does not offer the choice. */
  canLimitDocuments?: boolean
}

export type ModelErrorCode = 'invalid_key' | 'unreachable' | 'model_not_found'
