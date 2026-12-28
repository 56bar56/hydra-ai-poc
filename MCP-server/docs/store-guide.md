# Adding a store

A store saves the library's data and runs its two searches. The interface is in [src/library/store.ts](../src/library/store.ts), and [src/stores/memory-store.ts](../src/stores/memory-store.ts) is a small working example.

## Steps

1. Add a class that implements `LibraryStore`, for example `src/stores/sqlite-store.ts`.
2. Add it to `STORES` in [src/stores/index.ts](../src/stores/index.ts):

   ```ts
   export const STORES = {
     memory: () => new MemoryStore(),
     sqlite: () => SqliteStore.open(':memory:'),
   };
   ```

3. Run the shared tests. They run for every entry in `STORES`:

   ```sh
   pnpm vitest run test/stores.test.ts
   ```

4. Turn it on with `"store": "sqlite"` in `library.config.json`.

Each check needs a new, empty store. The SQLite example uses `:memory:` for that reason. Using a real file, a permanent folder for file copies, and restarts are part of ticket 16, which we do together.

## Rules that are easy to miss

- `commitContent` is all or nothing, and must fail if the file was deleted.
- Two files may have the same `sha256`.
- `updateFile` ignores an ID that does not exist.
- Searches return only files whose status is `ready`.
- `searchByWords` must find a word inside a longer one (`נוהל` in `והנוהל`), rank exact words first, and work for two-letter words.
- `fileIds` limits both searches and `listFiles`. Filter **before** ranking, and count word weights only in those files. An empty list finds nothing, and unknown IDs are ignored.
- `deleteFile` also takes the file out of its collections. `deleteCollection` keeps the files.
- `setFileCollections` replaces all collections of the file in one step.
- Search terms are text from users. Characters such as `%`, `_`, `"` and `*` have no special meaning.

The library cleans the text before it calls the store. `searchText` and `terms` are already lower-case, without niqqud, and with the same quote marks and dashes, so the store does not need to know Hebrew.
