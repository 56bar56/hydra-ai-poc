import type { LibraryStore } from '../library/store.ts';
import { MemoryStore } from './memory-store.ts';

/** Every store the "store" setting can choose. See docs/store-guide.md for adding one. */
export const STORES = {
  memory: () => new MemoryStore(),
} satisfies Record<string, () => LibraryStore | Promise<LibraryStore>>;

export type StoreName = keyof typeof STORES;
export const STORE_NAMES = Object.keys(STORES) as [StoreName, ...StoreName[]];
