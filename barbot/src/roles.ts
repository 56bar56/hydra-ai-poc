import type { Role } from './api/types.ts'

/**
 * What a role may do. The server checks the same rules on every call. The UI only hides what would be refused.
 * - documents: add, replace, retry and delete documents
 * - manage: collections, the model and members
 * - owners: make someone an Owner, and change or remove an Owner
 */
export const PERMISSIONS = {
  ask: ['owner', 'admin', 'editor', 'member'],
  documents: ['owner', 'admin', 'editor'],
  manage: ['owner', 'admin'],
  owners: ['owner'],
} as const satisfies Record<string, readonly Role[]>

export type Permission = keyof typeof PERMISSIONS

/** A server without roles sends none, and then everyone may do everything. null means that the person has no workspace. */
export function allows(role: Role | null | undefined, permission: Permission): boolean {
  if (role === undefined) return true
  return role !== null && (PERMISSIONS[permission] as readonly Role[]).includes(role)
}
