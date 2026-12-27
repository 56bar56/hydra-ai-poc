// The contract between the UI and the backend. The mock API implements the same types.

export const DOCUMENT_TYPES = ['pdf', 'docx', 'pptx', 'xlsx', 'md'] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]
export const MAX_FILE_BYTES = 50 * 1024 * 1024

export function documentTypeOf(fileName: string): DocumentType | undefined {
  const extension = fileName.split('.').pop()?.toLowerCase()
  return DOCUMENT_TYPES.find((type) => type === extension)
}

export type DocumentStatus = 'uploading' | 'processing' | 'ready' | 'failed'
export type DocumentError = 'password_protected' | 'unreadable' | 'internal'

export interface KnowledgeDocument {
  id: string
  name: string
  /** Users upload a DocumentType. The assistant can also add text and code files. */
  type: DocumentType | 'txt' | 'code'
  sizeBytes: number
  status: DocumentStatus
  /** Set only when status is "failed". */
  error: DocumentError | null
  /** ISO 8601 */
  uploadedAt: string
}

export type RejectReason = 'unsupported_type' | 'too_large'

export interface UploadResult {
  accepted: KnowledgeDocument[]
  rejected: { name: string; reason: RejectReason }[]
}

export interface SourceLocation {
  kind: 'page' | 'slide' | 'sheet' | 'section'
  /** Page or slide number, sheet name, or heading. */
  value: string
}

/** A piece of a document's extracted text. */
export interface Passage {
  location: SourceLocation
  text: string
}

export interface SearchHit extends Passage {
  documentId: string
  documentName: string
  /** 0 to 1, higher is more relevant. */
  score: number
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
