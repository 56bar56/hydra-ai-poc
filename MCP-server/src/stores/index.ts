import type { LibraryStore } from '../library/store.ts';
import { MemoryStore } from './memory-store.ts';
import { PostgresStore } from './postgres-store.ts';

export interface StoreOptions {
  /** Where the database is. Only the stores that use one need it. */
  databaseUrl?: string;
}

/** Every store the "store" setting can choose. See docs/store-guide.md for adding one. */
export const STORES = {
  memory: () => new MemoryStore(),
  postgres: ({ databaseUrl }) => PostgresStore.open(requireUrl(databaseUrl)),
} satisfies Record<string, (options: StoreOptions) => LibraryStore | Promise<LibraryStore>>;

function requireUrl(url: string | undefined): string {
  if (url) return url;
  throw new Error('This store needs a database URL.');
}

export type StoreName = keyof typeof STORES;
export const STORE_NAMES = Object.keys(STORES) as [StoreName, ...StoreName[]];
