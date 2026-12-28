# Document versions API: what the MCP server needs to add

For Bar, and for the coding agent that builds this. The UI side is finished and in `main`. The server side below is not started. [server-work-for-bar.md](server-work-for-bar.md) has an overview of everything the UI needs. Tested code for this is in [server-implementation.md](server-implementation.md).

**Goal (F-05):** a user replaces a document with a new version, and the old version leaves search and answers. The document keeps its ID, so its collections and links still work.

**Scope:** 2 new HTTP calls and 3 new document fields in `MCP-server/`. Old versions are not kept, so there is no version history.

**Most of the work already exists.** When `add_file` gets a changed file, `Library` replaces it under the same ID and keeps the old version in use until the new one is ready. This task lets the UI do the same with an upload, and lets it see how that is going.

## Format

New fields of `KnowledgeDocument`. The types in [barbot/src/api/types.ts](../barbot/src/api/types.ts) are the source of truth:

```ts
interface KnowledgeDocument {
  // ...the existing fields describe the version in use
  uploadedAt: string           // when the FIRST version was uploaded; does not change
  version?: number             // the version in use, from 1
  versionUploadedAt?: string   // when the version in use was uploaded, ISO 8601
  replacement?: Replacement | null
}

/** A new version that is not in use yet. */
interface Replacement {
  name: string                 // of the new file
  status: 'processing' | 'failed'
  error: 'password_protected' | 'unreadable' | 'internal' | null  // only when failed
}
```

The fields are optional only so that the server still compiles today. Send all three for every document, also for new ones (`version: 1`, `replacement: null`). **The UI shows the feature as soon as documents have a `version`**, so add that field last, or in the same pull request as the calls.

## Calls

Both need the same token as the other `/api` calls.

| Call | Body | Success | Errors |
|---|---|---|---|
| `POST /api/documents/{id}/replacement` | multipart, one file in the field `file` | `202` with the document | `400`, `404`, `409`, `413`, `415` |
| `DELETE /api/documents/{id}/replacement` | | `204`, no body | `404` if there is no such document |

`POST` answers straight away, and the file is processed in the background. The UI polls `GET /api/documents`.

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_INPUT` (exists) | There is no file in the field `file` |
| 404 | `FILE_NOT_FOUND` (exists) | No document has this ID |
| 409 | `SAME_CONTENT` (new) | The file is identical to the version in use |
| 413 | `FILE_TOO_LARGE` (exists) | The file is too large |
| 415 | `UNSUPPORTED_TYPE` (exists) | Not one of `pdf`, `docx`, `pptx`, `xlsx`, `md`, or the content does not match the type |

The UI shows a different message for each of 404, 409, 413 and 415.

### Example

"Leave policy.docx" is replaced by "Leave policy 2027.pdf". The answer to `POST`, and the list while it is processing:

```json
{
  "id": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a",
  "name": "Leave policy.docx",
  "type": "docx",
  "sizeBytes": 53982,
  "status": "ready",
  "error": null,
  "uploadedAt": "2026-12-27T12:51:08.389Z",
  "version": 1,
  "versionUploadedAt": "2026-12-27T12:51:08.389Z",
  "replacement": { "name": "Leave policy 2027.pdf", "status": "processing", "error": null }
}
```

| Then | Fields that change |
|---|---|
| It succeeds | `name`, `type` and `sizeBytes` are those of the new file, `version` is 2, `versionUploadedAt` is new, `replacement` is `null` |
| It fails | Only `replacement`: `{ "name": "Leave policy 2027.pdf", "status": "failed", "error": "password_protected" }` |

## Rules

1. **The old version stays in use until the new one is ready:** in search, passages, download, the MCP tools and `status`. Then everything switches in one step.
2. **If the new version fails, the old one stays in use.** `replacement` keeps the reason until the next `POST` or `DELETE`.
3. **After a successful switch, nothing of the old version is left:** no passages, vectors or file.
4. **`version` goes up by 1 only when a new version comes into use.** Failed and cancelled ones do not count.
5. **A document that was never ready has nothing to keep.** If its status is `failed` or `processing`, the new file takes its place at once: `status` is `processing`, `replacement` is `null` and `version` stays 1. Identical content is allowed here.
6. **The newest upload wins.** A `POST` while another new version is processing stops that one.
7. **`DELETE`** stops a new version that is processing, or forgets one that failed. With no replacement it does nothing, and still answers `204`.
8. **Deleting the document** also stops its replacement.
9. **The new file may have another type or name** than the old one, or the same content as another document.
10. **Uploading with `POST /api/documents` does not change.** The UI asks the user when a name already exists, and then uses the right call.
11. **The other ways to replace a file count too:** when `add_file` or `save_text` replaces a document, `version` goes up and `replacement` shows the progress.

## Where it probably goes

Suggestions, from reading the current code:

| File in `MCP-server/` | Change |
|---|---|
| `src/library/types.ts` | `FileRecord` gets `version`, `versionCreatedAt` and `replacement` |
| `src/library/library.ts` | A method such as `replaceUpload(id, incoming, name)`, inside `#exclusive`: check the type, first bytes and hash, call `#stopJob`, then `#start` with a new record that has the same `id` and `createdAt` |
| `src/library/library.ts`, `#start` and `#index` | They already leave a `ready` record alone. Now they also save `replacement` when work starts and when it fails, and set `version` in the record given to `commitContent` |
| `src/library/errors.ts`, `src/api/error.filter.ts` | `SAME_CONTENT`, with status 409 |
| `src/api/documents.controller.ts` | The two calls. `UploadReceiver.receive` already reads one file from the field `file`, but also accepts text and code files, so check `UPLOAD_TYPES` too |
| `src/api/ui-format.ts`, `src/api/dto.ts` | The new fields |
| `docs/api.md`, `docs/store-guide.md` | The calls, the fields and the error code |

Easy to miss:

- **A cancelled job can delete the copy of the next one.** Copies are named after their content, so cancelling a waiting version and uploading the same file again makes both jobs use one copy. The old job must not remove it.
- When `add_file` finds that the original was changed back, it stops the running job. It must then clear `replacement` too.
- `retry` and `saveText` build a new record with `newRecord`, so make sure they keep or raise `version`, and don't reset it to 1.
- When a stopped job ends, it must not write its error over the `replacement` of the job that took its place.
- If a document added by `add_file` is replaced by an upload, decide what happens to `sourcePath`. If it is cleared, a later `add_file` of the same path adds a separate document. If it is kept, that call replaces the user's upload. Clearing it looks safer.

For the database later: `version`, `version_created_at` and the replacement's name, status and error can be columns of the documents table.

## Checks

- [ ] In `test/documents-api.test.ts`, the `Contract` type still compiles, and new uploads have `version: 1`
- [ ] While a new version is processing, search and passages return only the old text (`embedder.pause()` helps here)
- [ ] When it is ready, search returns only the new text, the ID is the same, `version` is 2, and one file copy is left on disk
- [ ] A new version that fails leaves the old one searchable, and gives the reason in `replacement`
- [ ] `DELETE` stops a running replacement and clears a failed one
- [ ] A second `POST` during processing wins, and `version` goes up only once
- [ ] Replacing a failed document works, and `version` stays 1
- [ ] Identical content gives `409`, an unknown ID `404`, and a wrong type `415`
- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass

To see it in the UI, run everything as in the [README](../README.md) and open **Documents**. Each document gets a button for a new version once the server sends `version`. [barbot/mock/handler.ts](../barbot/mock/handler.ts) has a small working version of these calls, used by the UI's tests.

## Good to know

An answer that is already in a chat keeps its old text. If the user continues that chat, the model still sees the old answer. This is not solved here.
