# API calls

Every call to the file library. For how it all fits together, read the [harness guide](harness-guide.md) first.

- **Address:** `http://127.0.0.1:3717`
- **Header on every call:** `Authorization: Bearer <token>`
- **`<token>`** is the shared token on a developer's computer, or the login of a person. See [With a login](../README.md#with-a-login)
- **Answers:** JSON
- **Try it in a browser:** http://127.0.0.1:3717/docs
- **Machine-readable (OpenAPI):** http://127.0.0.1:3717/docs-json

| Call | What it does |
|---|---|
| [`POST /api/files`](#upload-a-file) | Upload a file |
| [`GET /api/files`](#list-files) | List files |
| [`GET /api/files/{id}`](#file-details-and-progress) | File details and indexing progress |
| [`GET /api/files/{id}/content`](#read-the-text) | Read the text of a file |
| [`DELETE /api/files/{id}`](#delete-a-file) | Delete a file |
| [`/api/documents`, `/api/search`, `/api/storage`](#calls-for-the-ui) | The calls the UI in `barbot/` uses |
| [`/mcp`](#mcp-tools-for-the-bot) | MCP tools for the bot |

**Which calls to use:** the UI uses the [calls for the UI](#calls-for-the-ui). The `/api/files` calls work on the same files and give more detail, such as progress in percent.

The TypeScript examples use this helper:

```ts
const url = 'http://127.0.0.1:3717';
const headers = { authorization: `Bearer ${process.env.LIBRARY_API_TOKEN}` };

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(url + path, { ...init, headers });
  const body = await response.json();
  if (!response.ok) throw new Error(`${body.error.code}: ${body.error.message}`);
  return body;
}
```

## The file object

Several calls return a file in this form:

```json
{
  "id": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a",
  "name": "נוהל עבודה.pdf",
  "type": "pdf",
  "origin": "upload",
  "source_path": null,
  "size_bytes": 53982,
  "status": "ready",
  "progress": null,
  "error": null,
  "warnings": [],
  "created_at": "2026-12-27T12:51:08.389Z",
  "updated_at": "2026-12-27T12:51:12.087Z"
}
```

| Field | Meaning |
|---|---|
| `type` | `text`, `markdown`, `code`, `pdf`, `docx`, `xlsx` or `pptx` |
| `origin` | `upload` (from the UI), `path` (from disk, by the bot) or `saved_text` (written by the bot) |
| `source_path` | Where the original is on disk. Only for `path` |
| `status` | `processing`, `ready` or `failed` |
| `progress` | While processing: `{ "stage": "embedding", "percent": 60 }`. Otherwise `null` |
| `progress.stage` | `extracting`, `chunking` or `embedding` |
| `error` | When failed: `{ "code": "...", "message": "..." }`. Otherwise `null` |
| `warnings` | Messages the user should see, such as pages without text |

## Upload a file

`POST /api/files`

Send `multipart/form-data` with one file in the field `file`.

```ts
const form = new FormData();
form.append('file', file); // a File from an <input type="file">
const { result, file: added } = await api('/api/files', { method: 'POST', body: form });
```

Do not set `Content-Type` yourself. `fetch` adds it.

```sh
curl -H "Authorization: Bearer $LIBRARY_API_TOKEN" -F "file=@plan.pdf" http://127.0.0.1:3717/api/files
```

**Answer:** `{ "result": "...", "file": { ... } }`

| Status | `result` | Meaning |
|---|---|---|
| `202` | `added` | New file. Indexing started |
| `202` | `updated` | This file failed before. Indexing started again with the same ID |
| `200` | `already_exists` | The library already has this file. `file` is the existing one |

**Errors:** `INVALID_INPUT`, `FILE_TOO_LARGE`, `UNSUPPORTED_TYPE`, `EXTRACTION_FAILED`

Problems found later, during indexing, do not appear here. They appear in the file's `error`.

## File details and progress

`GET /api/files/{id}`

Call it about once a second after an upload, until `status` is not `processing`.

```ts
let current = added;
while (current.status === 'processing') {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  current = await api(`/api/files/${added.id}`);
}
```

**Answer:** a [file object](#the-file-object). For a failed file:

```json
{
  "status": "failed",
  "progress": null,
  "error": { "code": "NO_TEXT_FOUND", "message": "No text was found in this file." }
}
```

(The other fields are left out here.) The call itself still returns `200`, because reading the details worked.

**Errors:** `FILE_NOT_FOUND`

## List files

`GET /api/files?page=1&page_size=50`

| Parameter | Default | Allowed |
|---|---|---|
| `page` | 1 | 1 or more |
| `page_size` | 50 | 1 to 200 |

**Answer:** newest first. `next_page` is `null` on the last page.

```json
{ "files": [], "total": 0, "page": 1, "next_page": null }
```

`files` holds [file objects](#the-file-object), including files that are processing or failed.

**Errors:** `INVALID_INPUT`

## Read the text

`GET /api/files/{id}/content?page=1`

Returns about 10,000 characters at a time. **`page` counts these pieces, not the pages of the document.** `from` and `to` say which part of the document the piece covers.

```json
{
  "file_id": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a",
  "file_name": "נוהל עבודה.pdf",
  "page": 1,
  "total_pages": 1,
  "next_page": null,
  "from": { "kind": "page", "label": "page 1", "page": 1 },
  "to": { "kind": "page", "label": "page 3", "page": 3 },
  "text": "נוהל עבודה מהבית\nוהנוהל החדש נכנס לתוקף..."
}
```

To get the whole text, call again with `next_page` until it is `null`, and join the `text` values. Tables from Word, Excel and PowerPoint are [Markdown tables](../../barbot/README.md#tables).

**Errors:** `FILE_NOT_FOUND`, `FILE_NOT_READY`, `PAGE_OUT_OF_RANGE`, `INVALID_INPUT`

## Calls for the UI

These follow the contract in [barbot/README.md](../../barbot/README.md). The types are in [barbot/src/api/types.ts](../../barbot/src/api/types.ts). Our tests check that both sides still agree.

| Call | Answer |
|---|---|
| `GET /api/documents` | All documents, newest first |
| `POST /api/documents` | `202` with `accepted` and `rejected`. Send files in the field `files`, up to 50 at a time |
| `DELETE /api/documents/{id}` | `204` |
| `POST /api/documents/{id}/retry` | `202` with the document. `409` if it has not failed |
| `POST /api/documents/{id}/replacement` | `202` with the document. Uploads a new version, one file in the field `file` |
| `DELETE /api/documents/{id}/replacement` | `204`. Stops a new version that is processing, or forgets one that failed |
| `PUT /api/documents/{id}/collections` | `204`. Takes `{ "collectionIds": [] }`, all the collections the document should be in |
| `GET /api/collections` | All collections, oldest first |
| `POST /api/collections` | `201` with the collection. Takes `{ "name", "description"? }` |
| `PATCH /api/collections/{id}` | The collection. Changes only the fields you send |
| `DELETE /api/collections/{id}` | `204`. Its documents stay |
| `PUT /api/feedback/{id}` | `204`. Saves the rating of an answer, or replaces it. The format is in [answer-feedback.md](../../docs/answer-feedback.md) |
| `GET /api/feedback` | All feedback, last saved first |
| `DELETE /api/feedback/{id}` | `204`. `404` if there is none |
| `GET /api/me` | The person who is logged in: `id`, `name`, `email` and `canLogOut` |
| `POST /api/logout` | `204`. Ends the login in the login system. The login proxy must still forget it, at `/oauth2/sign_out` |
| `GET /api/documents/{id}/content` | The original file, as a download |
| `GET /api/documents/{id}/passages` | The text in order, by page, slide, sheet or heading. `409` if it is not ready |
| `GET /api/search?q=` | [Search](#search) |
| `GET /api/storage` | `usedBytes`, and `totalBytes` (used by the library, plus free space on its disk) |

`/api/chat`, `/api/models` and `/api/usage` are not here. They belong to the agent loop.

A document:

```json
{
  "id": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a",
  "name": "נוהל עבודה.pdf",
  "type": "pdf",
  "sizeBytes": 53982,
  "status": "ready",
  "error": null,
  "uploadedAt": "2026-12-27T12:51:08.389Z",
  "version": 1,
  "versionUploadedAt": "2026-12-27T12:51:08.389Z",
  "replacement": null,
  "warnings": [
    {
      "code": "unread_pictures",
      "message": "3 picture(s) were not read, so what is in them cannot be found: page 1, page 4",
      "count": 3,
      "locations": [{ "kind": "page", "value": "1" }, { "kind": "page", "value": "4" }]
    }
  ]
}
```

- **Upload** accepts `pdf`, `docx`, `pptx`, `xlsx` and `md`. A refused file is in `rejected` with the reason `unsupported_type` or `too_large`, and the other files are still added. A file whose content does not match its name is also `unsupported_type`. A file the library already has is returned in `accepted` as the existing document.
- **A new version** keeps the document's ID and collections. The old version stays in use until the new one is ready. Meanwhile, `replacement` has the `name`, `status` (`processing` or `failed`) and `error` of the new one. If it fails, the old version stays. The full rules are in [document-versions-api.md](../../docs/document-versions-api.md#rules).
- **`warnings`** say what was not read in a document that is `ready`. They are not errors. `code` is `unread_pictures`, `no_text`, `formulas_left_out`, `encoding_guessed`, or `other` for warnings from before they had a code. `message` is in English. `locations` is empty when the places are not known, as in a Word document without headings. A document gets them when it is read, so one that was uploaded before #60 must be uploaded again.
- **`uploadedAt`** is the date of the first version, and `versionUploadedAt` of the one in use.
- **Collection** names have 1 to 60 characters and are unique, ignoring upper and lower case. The format and rules are in [collections-api.md](../../docs/collections-api.md#format).
- **`type`** can also be `txt` or `code`, for files the bot added.
- **`error`** is `password_protected`, `unreadable` (damaged, scanned or an old format) or `internal` (such as Ollama not running).

## Search

`GET /api/search?q=...&limit=8`

| Parameter | Default | Allowed |
|---|---|---|
| `q` | Required | Up to 2,000 characters. Empty text returns `[]` |
| `limit` | 8 | 1 to 20 |

```ts
const query = encodeURIComponent('כמה ימי חופשה מגיעים לי?');
const hits = await api(`/api/search?q=${query}&limit=5`);
```

**Answer:** best match first

```json
[
  {
    "documentId": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a",
    "documentName": "נוהל עבודה.pdf",
    "location": { "kind": "page", "value": "2" },
    "text": "חופשה שנתית\nכל עובד זכאי ל-18 ימי חופשה בשנה...",
    "score": 1
  }
]
```

`kind` is `page`, `slide`, `sheet` or `section`. `value` is the page or slide number, the sheet name, or all headings above the text, such as `Travel > Overview`. Text without a heading uses the file name. A search result and its passage in `/passages` have the same `location`. Tables from Word, Excel and PowerPoint are [Markdown tables](../../barbot/README.md#tables) in `text`.

`score` is from 0 to 1 and only orders the results. It is not a confidence. The closest parts are returned even when nothing answers the question. The list is empty when no file is ready.

**Errors:** `INVALID_INPUT`, `EMBEDDING_UNAVAILABLE`

### Locations

This is the form used by the MCP tools and the `/api/files` calls. `label` is ready to show. The other fields depend on `kind`:

| `kind` | Files | Fields | Example of `label` |
|---|---|---|---|
| `page` | PDF | `page` | `page 2` |
| `slide` | PowerPoint | `slide` | `slide 7` |
| `sheet` | Excel | `sheet`, `from_row`, `to_row` | `sheet "Staff", rows 2-40` |
| `section` | Word | `headings`, `from_paragraph`, `to_paragraph` | `Travel > paragraphs 7-8` |
| `lines` | Text, Markdown, code | `from_line`, `to_line`, and `headings` for Markdown | `Setup > lines 1-20` |

## Delete a file

`DELETE /api/files/{id}`

Ask the user first. This cannot be undone. The user's original file is not touched. It also works while the file is still processing.

```json
{ "deleted": true, "file_id": "2eb8864d-b99d-4a4a-a8e0-df78acc4756a", "file_name": "נוהל עבודה.pdf" }
```

**Errors:** `FILE_NOT_FOUND`

## MCP tools for the bot

Address: `http://127.0.0.1:3717/mcp`, over Streamable HTTP, with the same token.

```ts
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const client = new Client({ name: 'harness', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }));

const instructions = client.getInstructions(); // add to the model's system prompt
const { tools } = await client.listTools(); // give these to the model

const result = await client.callTool({ name: 'search_files', arguments: { query: 'ימי חופשה' } });
```

| Tool | Input | Returns |
|---|---|---|
| `search_files` | `query`, `limit` (default 8, at most 20), `file_ids` ([below](#only-some-files)) | `results`: a list with `file_id`, `file_name`, `location` ([form](#locations)), `place`, `score` and `text`. `place` names the location like `GET /api/search`, so the UI can open it |
| `read_file` | `file_id`, `page` (default 1) | The same as [Read the text](#read-the-text) |
| `list_files` | `page`, `page_size` (default 50), `file_ids` ([below](#only-some-files)) | The same as [List files](#list-files) |
| `add_file` | `path`, the full path of a file on disk | `result` and `file`, as in [Upload](#upload-a-file) |
| `save_text` | `name` (ending in `.md` or `.txt`), `text` (up to 1 MB), `overwrite` (default `false`) | `result` and `file`, as in [Upload](#upload-a-file) |
| `delete_file` | `file_id` | The same as [Delete](#delete-a-file) |

### Results

When a tool works, `structuredContent` has the data, and `content` has the same data as JSON text for the model.

When a tool fails, `isError` is `true`. Give the text to the model so it can fix the call:

```json
{
  "content": [
    {
      "type": "text",
      "text": "NAME_EXISTS: A saved text named \"סיכום.md\" already exists. Choose another name, or set overwrite to true to replace it."
    }
  ],
  "isError": true
}
```

If the input has the wrong form, the text starts with `Input validation error` and has no code.

### Long calls

`add_file` and `save_text` wait until the file is indexed. Allow them more time, and show progress if you like:

```ts
await client.callTool(
  { name: 'add_file', arguments: { path: 'C:\\docs\\plan.pdf' } },
  {
    timeout: 10 * 60 * 1000,
    onprogress: ({ progress, message }) => console.log(`${message} ${progress}%`),
  },
);
```

### Only some files

With `file_ids`, `search_files` and `list_files` use only those files, and `total` counts only them. IDs that do not exist are ignored. **An empty list means no files.** Leave `file_ids` out for all files.

## Error codes

```json
{ "error": { "code": "UNAUTHORIZED", "message": "The login has expired. Log in and try again." } }
```

| Code | Status | What to do |
|---|---|---|
| `INVALID_INPUT` | 400 | Fix the value named in the message |
| `PAGE_OUT_OF_RANGE` | 400 | Use a page in the range given in the message |
| `UNAUTHORIZED` | 401 | Log in again, or send the correct token |
| `LOGIN_UNAVAILABLE` | 503 | The login system does not answer. Try again soon |
| `HOST_NOT_ALLOWED` | 403 | Call the server as `127.0.0.1` or `localhost` |
| `ORIGIN_NOT_ALLOWED` | 403 | Add the web page's address to `allowedOrigins` |
| `FILE_NOT_FOUND` | 404 | Refresh the list. The file was deleted, or an in-memory library restarted |
| `COLLECTION_NOT_FOUND` | 404 | Refresh the list. The collection was deleted, or an in-memory library restarted |
| `FEEDBACK_NOT_FOUND` | 404 | There is no such feedback, so there is nothing to delete |
| `ROUTE_NOT_FOUND` | 404 | Check the address of the call |
| `FILE_NOT_READY` | 409 | Wait until the file is `ready`, or show why it failed |
| `SAME_CONTENT` | 409 | The new version is identical to the one in use. Choose another file |
| `COLLECTION_EXISTS` | 409 | Ask for another name |
| `FILE_TOO_LARGE` | 413 | Show the limit from the message |
| `UNSUPPORTED_TYPE` | 415 | Show the supported types from the message |
| `NOT_FAILED` | 409 | Only a failed document can be retried |
| `ORIGINAL_MISSING` | 410 | Our copy of the original is gone, so it cannot be downloaded or retried. Delete the document and add it again |
| `EXTRACTION_FAILED` | 422 | The file is damaged, in an old format or took too long. Show the message |
| `INTERNAL_ERROR` | 500 | Show a general error and check the library's log |
| `EMBEDDING_UNAVAILABLE` | 503 | Ollama is not running, or the model is missing. The message says how to fix it |
| `LIBRARY_UNAVAILABLE` | 503 | The server lost its connection to the library. It tries again by itself, so repeat the call after a moment |

Only in a file's `error` field:

| Code | Meaning |
|---|---|
| `NO_TEXT_FOUND` | The file has no text. A PDF may be scanned |
| `PASSWORD_PROTECTED` | The file has a password. Ask the user to remove it and upload the file again |

`EXTRACTION_FAILED` and `EMBEDDING_UNAVAILABLE` can also appear there.

Only in MCP tools:

| Code | Meaning |
|---|---|
| `NO_ALLOWED_FOLDERS` | `allowedFolders` in the config is empty |
| `PATH_NOT_ALLOWED` | The path is outside the allowed folders |
| `SOURCE_NOT_FOUND` | There is no file at this path |
| `NAME_EXISTS` | A saved text with this name exists. Use another name or `overwrite` |
