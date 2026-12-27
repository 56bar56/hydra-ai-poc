import type { KnowledgeDocument } from '../api/types'

export function TypeBadge({ type }: { type: KnowledgeDocument['type'] }) {
  return <span className={`type-badge type-${type}`}>{type.toUpperCase()}</span>
}
