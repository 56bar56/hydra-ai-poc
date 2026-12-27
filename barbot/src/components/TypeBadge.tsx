import type { DocumentType } from '../api/types'

export function TypeBadge({ type }: { type: DocumentType }) {
  return <span className={`type-badge type-${type}`}>{type.toUpperCase()}</span>
}
