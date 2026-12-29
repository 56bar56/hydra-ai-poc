# Adding a store

A store saves the library's data and runs its two searches. The interface is in [src/library/store.ts](../src/library/store.ts), and [src/stores/memory-store.ts](../src/stores/memory-store.ts) is a small working example.

## Steps

[src/stores/postgres-store.ts](../src/stores/postgres-store.ts) is the PostgreSQL store.

1. Add a class that implements `LibraryStore`.
2. Add it to `STORES` in [src/stores/index.ts](../src/stores/index.ts):

   ```ts
   export const STORES = {
     memory: () => new MemoryStore(),
     postgres: ({ databaseUrl, ...options }) =>
       PostgresStore.open({ ...options, databaseUrl: requireUrl(databaseUrl) }),
   };
   ```

3. Run the shared tests. They run for every entry in `STORES`. A store other than `memory` gets the address of a new, empty PostgreSQL database for each check:

   ```sh
   pnpm vitest run test/stores.test.ts
   ```

4. Turn it on with `"store"` in `library.config.json`. `postgres` is the default.

The library itself keeps the file copies and continues after a restart. A store only has to return everything it saved. Copies are kept in `filesFolder` for every store except `memory`.

## Change the PostgreSQL schema

Add an entry to the end of `SCHEMA_UPDATES` in [src/stores/postgres-schema.ts](../src/stores/postgres-schema.ts). The server runs the missing entries when it starts, each in its own transaction. Never change an entry that has been merged, because databases that already ran it will not run it again.

## Rules that are easy to miss

- A store that keeps its data must let only one server use it, and refuse another `embeddingModel` than its vectors were made with. Throw a `ConfigError` that says what to do. When it cannot be reached, throw `LIBRARY_UNAVAILABLE`, and indexing tries again later. In the PostgreSQL store, [postgres-hold.ts](../src/stores/postgres-hold.ts) does this, and every change must go through its `write`.
- `commitContent` is all or nothing, and must fail if the file was deleted.
- `saveProgress` keeps vectors of a file that is still being indexed. No search or read may find them. Never return vectors that were saved with another key, and remove them in `commitContent`, `deleteFile` and an `updateFile` with another `sha256`.
- Two files may have the same `sha256`.
- `updateFile` ignores an ID that does not exist.
- Searches return only files whose status is `ready`.
- `searchByWords` must find a word inside a longer one (`נוהל` in `והנוהל`), rank exact words first, and work for two-letter words.
- `fileIds` limits both searches and `listFiles`. Filter **before** ranking, and count word weights only in those files. An empty list finds nothing, and unknown IDs are ignored.
- `deleteFile` also takes the file out of its collections. `deleteCollection` keeps the files.
- `setFileCollections` replaces all collections of the file in one step.
- Search terms are text from users. Characters such as `%`, `_`, `"` and `*` have no special meaning.

The library cleans the text before it calls the store. `searchText` and `terms` are already lower-case, without niqqud, and with the same quote marks and dashes, so the store does not need to know Hebrew.
