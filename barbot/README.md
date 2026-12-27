# Knowledge AI UI

React UI for the knowledge base, in Hebrew and English.

```
npm install
npm run dev        # starts the UI with a built-in mock API
npm test
npm run build
```

### Use the real MCP server

1. Start the MCP server with a token (see the [MCP server README](../MCP-server/README.md)).
2. Copy `.env.example` to `.env.local` and set:

   ```
   BARBOT_API_URL=http://127.0.0.1:3717
   BARBOT_API_TOKEN=<the same value as LIBRARY_API_TOKEN>
   ```

3. Restart `npm run dev`. The mock is now off.

The dev server adds the token to each request, so it never reaches the browser. Chat fails and token usage shows as unavailable in this mode, because `/api/chat` and `/api/usage` belong to the agent loop, which does not exist yet.

Fonts and icons are bundled, so the running app needs no internet access.

## API the UI expects

Types are in [src/api/types.ts](src/api/types.ts). The [MCP server](../MCP-server/docs/api.md#calls-for-the-ui) implements all of it except `/api/usage` and `/api/chat`.

| Request | Response |
|---|---|
| `GET /api/documents` | `KnowledgeDocument[]` |
| `POST /api/documents` (multipart, field `files`, repeatable) | `202` `UploadResult` |
| `DELETE /api/documents/:id` | `204`; also removes its passages from search |
| `POST /api/documents/:id/retry` | `202` `KnowledgeDocument`; `409` if it has not failed |
| `GET /api/documents/:id/content` | The original file, sent as a download |
| `GET /api/documents/:id/passages` | `Passage[]`, the extracted text in document order; `409` if not ready |
| `GET /api/search?q=` | `SearchHit[]`, best first |
| `GET /api/usage` | `TokenUsage` |
| `GET /api/storage` | `StorageInfo` |

The UI sends each file in its own upload request, at most three at a time.

### Chat

`POST /api/chat` takes the whole conversation, so the server does not need to store it:

```json
{ "messages": [{ "role": "user", "content": "..." }] }
```

`role` is `user` or `assistant`. The response is a `text/event-stream`. Each event has a JSON `data` field:

| Event | Data | Meaning |
|---|---|---|
| `delta` | `{ "text": "..." }` | The next piece of the answer. Citations appear in the text as `[1]`, `[2]` |
| `citation` | `{ "number": 1, "documentId": "...", "documentName": "...", "location": { "kind": "page", "value": "7" }, "passage": "...", "quote": "..." }` | The source behind a number. `passage` is the text search returned, and `quote` is the exact words in it that support the claim. The UI highlights the quote inside the passage |
| `done` | `{ "found": true, "inputTokens": 0, "outputTokens": 0 }` | The answer is complete. `found` is false when the documents have no answer |
| `error` | `{ "code": "model_unavailable" }` or `{ "code": "internal" }` | The answer failed. No more events follow |

When the user stops an answer, the UI closes the connection, and the server should stop the model. A stream that ends without `done` or `error` is shown as a failure. Answers are Markdown, but images and links are not shown, because the model may copy them from an untrusted document.

In the mock, files take 4 seconds to process. A file with `fail` in its name fails once, then succeeds on retry. Chat answers are canned and use only the sample files. A question with the word `fail` breaks midway.
