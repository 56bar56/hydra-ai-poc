# Collections API: what the MCP server needs to add

For Bar, and for the coding agent that builds this. The UI side is finished and in `main`. The server side below is not started. [server-work-for-bar.md](server-work-for-bar.md) has an overview of everything the UI needs. Tested code for this is in [server-implementation.md](server-implementation.md).

**Goal (F-04):** users group documents into named collections, such as "נהלי HR" or "צוות Hydra". A document can be in several collections, or in none.

**Scope:** 5 new HTTP calls in `MCP-server/`, plus one change to what deleting a document does. Existing calls and formats stay the same. `KnowledgeDocument` has no new field.

## Format

The types are in [barbot/src/api/types.ts](../barbot/src/api/types.ts), and are the source of truth:

```ts
interface Collection {
  id: string
  name: string
  description: string    // "" when there is none
  documentIds: string[]  // each document once, any status, no deleted ones
  createdAt: string      // ISO 8601
}
```

## Calls

All of them need the same token as the other `/api` calls. Bodies are JSON.

| Call | Body | Success | Errors |
|---|---|---|---|
| `GET /api/collections` | | `200` `Collection[]`, oldest first | |
| `POST /api/collections` | `{ name, description? }` | `201` `Collection`, with no documents | `400`, `409` |
| `PATCH /api/collections/{id}` | `{ name?, description? }` | `200` `Collection` | `400`, `404`, `409` |
| `DELETE /api/collections/{id}` | | `204`, no body | `404` |
| `PUT /api/documents/{id}/collections` | `{ collectionIds: string[] }` | `204`, no body | `400`, `404` |

Errors use the server's normal form, `{ "error": { "code", "message" } }`:

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_INPUT` (exists) | A value is missing, too long or of the wrong type |
| 404 | `FILE_NOT_FOUND` (exists) | No document has this ID |
| 404 | `COLLECTION_NOT_FOUND` (new) | No collection has this ID |
| 409 | `COLLECTION_EXISTS` (new) | Another collection has this name |

The UI depends on the `409`: it then asks the user for another name.

### Examples

```http
POST /api/collections
{ "name": "נהלי HR", "description": "חופשות, שכר וקליטה" }

201
{
  "id": "5b0c6a0e-6f0f-4a53-9f0e-3f3c1f0f7a11",
  "name": "נהלי HR",
  "description": "חופשות, שכר וקליטה",
  "documentIds": [],
  "createdAt": "2026-12-28T10:00:00.000Z"
}
```

```http
PUT /api/documents/2eb8864d-b99d-4a4a-a8e0-df78acc4756a/collections
{ "collectionIds": ["5b0c6a0e-6f0f-4a53-9f0e-3f3c1f0f7a11"] }

204
```

## Rules

1. **Names:** remove spaces at both ends, then require 1 to 60 characters. Names are unique, ignoring upper and lower case. Saving a collection under its own name is allowed.
2. **Descriptions:** remove spaces at both ends. At most 200 characters, and may be empty.
3. **`PATCH`** changes only the fields it receives, and never `documentIds`.
4. **`PUT` replaces the whole list:** afterwards the document is in exactly the collections sent. `[]` takes it out of all of them. Repeated IDs count once.
5. **`PUT` is all or nothing:** if one ID is unknown, answer `404` and change nothing.
6. **Any status:** documents that are processing or failed can be in collections too.
7. **Deleting a collection never deletes documents.**
8. **Deleting a document removes it from every collection.** This must also happen for `DELETE /api/files/{id}` and the `delete_file` tool.
9. **A document keeps its collections** when it is processed again (retry), or when a saved text is overwritten, because its ID stays the same.

## Where it probably goes

Suggestions, from reading the current code:

| File in `MCP-server/` | Change |
|---|---|
| `src/library/types.ts` | A `CollectionRecord` type |
| `src/library/store.ts` | Methods to list, create, update and delete collections, and to set a document's collections. `deleteFile` also removes the document from its collections |
| `src/stores/memory-store.ts` | Implement them |
| `src/library/library.ts` | The rules above. Run changes inside `#exclusive`, like `deleteFile`, so two requests can't create the same name |
| `src/library/errors.ts`, `src/api/error.filter.ts` | The two new codes, with status 404 and 409 |
| `src/api/collections.controller.ts` (new), `src/app.module.ts` | The four `/api/collections` calls. Validate with `zod`. **The server does not read JSON bodies today** (`bodyParser: false` in `src/http.ts`), so these calls need a parser of their own |
| `src/api/documents.controller.ts` | `PUT documents/:id/collections` |
| `src/api/dto.ts` | A `CollectionDto` for the API page |
| `test/server.test.ts` | It lists every route, so add the new ones |
| `docs/api.md`, `docs/store-guide.md` | The new calls, error codes and store rules |

For the database later, this matches the original spec: a table `collections (id, name, description, created_at)` with a unique index on the lower-case name, and a table `document_collections (document_id, collection_id)` whose rows are deleted together with either side.

With the memory store, collections disappear when the server restarts, as documents do.

## Checks

- [ ] In `test/documents-api.test.ts`, add the collection format to the `Contract` type, compared with `Ui.Collection`
- [ ] In `test/store-contract.ts`, test the new store methods, so that every future store is tested too
- [ ] Creating, editing, listing and deleting work, with a Hebrew name
- [ ] The same name in other letter case gives `409`, and an empty or 61-character name gives `400`
- [ ] A document can be in two collections, and `[]` takes it out of both
- [ ] A `PUT` with one unknown collection gives `404` and changes nothing
- [ ] Deleting a document takes it out of its collections, and deleting a collection keeps its documents
- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass

To see it in the UI, run everything as in the [README](../README.md) and open **Collections**. The warning there disappears once `GET /api/collections` works. [barbot/mock/handler.ts](../barbot/mock/handler.ts) has a small working version of these calls, used by the UI's tests.

## Not part of this

- **Asking about one collection only** (F-12). This will need a filter in search, and changes in the agent.
- **Permissions for each collection** (F-19). The POC has no login.
- **MCP tools for collections.** The bot does not need them yet.
