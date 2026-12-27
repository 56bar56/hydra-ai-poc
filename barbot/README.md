# Knowledge AI UI

React UI for the knowledge base, in Hebrew and English.

```
npm install
npm run dev        # starts the UI with a built-in mock API
npm test
npm run build
```

To use a real backend, copy `.env.example` to `.env.local` and set `BARBOT_API_URL`.
Fonts and icons are bundled, so the running app needs no internet access.

## API the UI expects

Types are in [src/api/types.ts](src/api/types.ts). This is a proposal to agree on with the backend team.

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

### Chat (draft)

Not implemented in the UI or the mock yet. `POST /api/chat` takes the whole conversation, so the server does not need to store it:

```json
{ "messages": [{ "role": "user", "content": "..." }] }
```

`role` is `user` or `assistant`. The response is a `text/event-stream`. Each event has a JSON `data` field:

| Event | Data | Meaning |
|---|---|---|
| `delta` | `{ "text": "..." }` | The next piece of the answer. Citations appear in the text as `[1]`, `[2]` |
| `citation` | `{ "number": 1, "documentId": "...", "documentName": "...", "location": { "kind": "page", "value": "7" }, "quote": "..." }` | The source behind a number. `quote` is copied exactly from the document |
| `done` | `{ "found": true, "inputTokens": 0, "outputTokens": 0 }` | The answer is complete. `found` is false when the documents have no answer |
| `error` | `{ "code": "model_unavailable" }` | The answer failed. No more events follow |

In the mock, files take 4 seconds to process. A file with `fail` in its name fails once, then succeeds on retry.
