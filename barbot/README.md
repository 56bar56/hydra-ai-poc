# Knowledge AI UI

React UI for the knowledge base, in Hebrew and English.

The UI always uses the real [MCP server](../MCP-server/README.md), so start that first. Chat and token usage also need the [agent](../agent/README.md). Then:

1. Copy `.env.example` to `.env.local` and set `BARBOT_API_TOKEN` to the same value as the server's `LIBRARY_API_TOKEN`.
2. Run:

   ```
   npm install
   npm run dev
   ```

`npm test` and `npm run build` don't need the server.

The dev server adds the token to each request, so it never reaches the browser. It sends `/api/chat`, `/api/models` and `/api/usage` to the agent, and everything else to the MCP server.

**There is no login in development.** Everyone is the same local person, and the UI shows no name. With [Docker](../docker/README.md#log-in), a login proxy answers `/oauth2/`. When any call returns `401`, the UI asks to log in again in a new tab and keeps the chats. If another person logs in, the page starts again. When a call returns `403`, the UI asks `/api/me` again, because the person's role may have changed. A `role` of `null` means that they belong to no workspace, and the UI then loads nothing else.

Fonts and icons are bundled, so the running app needs no internet access.

## API the UI expects

Types are in [src/api/types.ts](src/api/types.ts). The [MCP server](../MCP-server/docs/api.md#calls-for-the-ui) implements all of it except `/api/chat`, `/api/models` and `/api/usage`, which are in the [agent](../agent/README.md). More about [collections](../docs/collections-api.md) and [document versions](../docs/document-versions-api.md).

| Request | Response |
|---|---|
| `GET /api/documents` | `KnowledgeDocument[]` |
| `POST /api/documents` (multipart, field `files`, repeatable) | `202` `UploadResult` |
| `DELETE /api/documents/:id` | `204`; also removes its passages from search |
| `POST /api/documents/:id/retry` | `202` `KnowledgeDocument`; `409` if it has not failed, `410` if the original is gone |
| `POST /api/documents/:id/replacement` (multipart, field `file`) | `202` `KnowledgeDocument`. Uploads a new version. The old one stays in use until the new one is ready |
| `DELETE /api/documents/:id/replacement` | `204`; stops a new version, or forgets one that failed |
| `GET /api/documents/:id/content` | The original file, sent as a download; `410` if it is gone. The UI sends `HEAD` first, to explain a failure |
| `GET /api/documents/:id/passages` | `Passage[]`, the extracted text in document order, with [tables in Markdown](#tables); `409` if not ready |
| `PUT /api/documents/:id/collections` | Takes `{ collectionIds }`, all the collections the document should be in. `204` |
| `GET /api/collections` | `Collection[]`, oldest first |
| `POST /api/collections` | Takes `{ name, description? }`. `201` `Collection`; `409` if the name is taken |
| `PATCH /api/collections/:id` | Takes `{ name?, description? }`. `Collection`; `409` if the name is taken |
| `DELETE /api/collections/:id` | `204`; its documents stay |
| `GET /api/search?q=&limit=` | `SearchHit[]`, best first. The Search screen asks for 20, the most that the server returns |
| `PUT /api/feedback/:id` | Takes `AnswerFeedback`. `204`; saves the rating of an answer, or replaces it. The UI makes the ID, a UUID, once for each answer |
| `DELETE /api/feedback/:id` | `204`; takes a rating back |
| `GET /api/feedback` | `SavedFeedback[]`, last saved first. The UI does not show them |
| `GET /api/me` | `Me`, the person who is logged in |
| `GET /api/members` | `Member[]`, first added first. **The server does not have the calls for members yet**, see [docs/members-api.md](../docs/members-api.md). The UI hides the screen until `Me` has a `role` |
| `POST /api/members` | Takes `{ email, role }`. `201` `Member`; `409` if the address is already a member |
| `PATCH /api/members/:id` | Takes `{ role }`. `Member`; `409` for the only Owner |
| `DELETE /api/members/:id` | `204`; `409` for the only Owner |
| `POST /api/logout` | `204`; ends the login in the login system. The UI then opens `/oauth2/sign_out`, where the login proxy forgets it |
| `GET /api/usage` | `TokenUsage` |
| `GET /api/models` | `ModelList` |
| `PUT /api/models` | Takes `{ label, apiKey? }`. Online models need `apiKey`. Returns the new `ModelList`, or 422 with `{ error: { code: ModelErrorCode } }`, and then the old model stays |
| `GET /api/storage` | `StorageInfo` |

The UI sends each file in its own upload request, at most three at a time.

### Chat

`POST /api/chat` takes the whole conversation, so the server does not need to store it:

```json
{ "messages": [{ "role": "user", "content": "..." }] }
```

`role` is `user` or `assistant`. An optional `documentIds` limits the answer to those documents. An empty list means no documents. The UI sends it only when `GET /api/models` returns `canLimitDocuments: true`, as the agent does. See [docs/question-scope-api.md](../docs/question-scope-api.md).

The response is a `text/event-stream`. Each event has a JSON `data` field:

| Event | Data | Meaning |
|---|---|---|
| `delta` | `{ "text": "..." }` | The next piece of the answer. Citations appear in the text as `[1]`, `[2]` |
| `citation` | `{ "number": 1, "documentId": "...", "documentName": "...", "location": { "kind": "page", "value": "7" }, "passage": "...", "quote": "..." }` | The source behind a number. `passage` is the text search returned, and `quote` is the exact words in it that support the claim. The UI highlights the quote inside the passage |
| `done` | `{ "found": true, "inputTokens": 0, "outputTokens": 0 }` | The answer is complete. `found` is false when the documents have no answer. The UI then says so itself. The text before it can be something the model wrote before it searched again |
| `error` | `{ "code": "model_unavailable" }` or `{ "code": "internal" }` | The answer failed. No more events follow |

When the user stops an answer, the UI closes the connection, and the server should stop the model. A stream that ends without `done` or `error` is shown as a failure. Answers are Markdown, but images and links are not shown, because the model may copy them from an untrusted document.

#### Tables

A table in a `text` or a `passage` has the form of a Markdown table. The line of dashes says that it is a table, so a text with only a `|` in it stays a text:

```
| Plan | Price |
|---|---|
| Basic \| small | ₪99 |
```

- The cells of the first row are empty when the header is not known. The UI then shows no header.
- A `|` in a cell is written as `\|`. A row can have fewer or more cells than the first one.
- The first column is the one that is read first. The UI puts it on the right when the table is in Hebrew.
- A long table can be in several search results. Each of them starts with the header, if it is known. Of a header with more than 500 characters, only the first columns are repeated.
- A `quote` can be a whole row, with its `|`. The UI then marks the text of each cell.

The MCP server writes tables from Word, PowerPoint, Excel and PDF in this form. A PDF does not say what a table is, so it only has those that [are clear](../MCP-server/docs/hebrew-pdf-check.md#tables-in-pdfs). A document that was uploaded before this has no tables: delete it and upload it again. The same file cannot be uploaded as a new version.

The folder `mock/` holds an in-memory backend with sample data. It checks roles as the real server should. **Only the automated tests use it.** Files there take 4 seconds to process. A file with `fail` in its name fails once, then succeeds on retry. As a new version of a document, it always fails. A chat question with the word `fail` breaks midway.
