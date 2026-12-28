# Adding a store

A store saves the library's data and runs its two searches. The interface is in [src/library/store.ts](../src/library/store.ts), and [src/stores/memory-store.ts](../src/stores/memory-store.ts) is a small working example.

## Steps

1. Add a class that implements `LibraryStore`, for example `src/stores/postgres-store.ts`.
2. Add it to `STORES` in [src/stores/index.ts](../src/stores/index.ts):

   ```ts
   export const STORES = {
     memory: () => new MemoryStore(),
     postgres: () => PostgresStore.open(/* a new, empty database */),
   };
   ```

3. Run the shared tests. They run for every entry in `STORES`:

   ```sh
   pnpm vitest run test/stores.test.ts
   ```

4. Turn it on with `"store": "postgres"` in `library.config.json`.

Each check needs a new, empty store. Connection settings, a permanent folder for file copies, and restarts are part of ticket 16, which we do together.

## Rules that are easy to miss

- `commitContent` is all or nothing, and must fail if the file was deleted.
- Two files may have the same `sha256`.
- `updateFile` ignores an ID that does not exist.
- Searches return only files whose status is `ready`.
- `searchByWords` must find a word inside a longer one (`נוהל` in `והנוהל`), rank exact words first, and work for two-letter words.
- Search terms are text from users. Characters such as `%`, `_`, `"` and `*` have no special meaning.

The library cleans the text before it calls the store. `searchText` and `terms` are already lower-case, without niqqud, and with the same quote marks and dashes, so the store does not need to know Hebrew.
