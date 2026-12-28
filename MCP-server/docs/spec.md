# File library server: spec

Status: agreed on 2026-12-27. Work is split into tickets in [tickets.md](tickets.md).

## 1. What we are building

A server that gives our AI bot a file library, a bit like uploading files to ChatGPT. Users add files, and the bot can list, read and search them, and save text it wrote.

It is one NestJS program with one library, reached in two ways:

- **HTTP API (`/api`)** for the harness UI, when a user uploads, views or deletes files.
- **MCP (`/mcp`)** for the bot, which calls six tools through the harness.

A third way, **MCP over stdio**, is a separate start mode for local tools such as Claude Code.

### Who owns what

| Part | Owner |
|---|---|
| MCP server, HTTP API, text extraction, chunking, embeddings, combining search results | This repo |
| Database: storing data, search by meaning, search by words | DB worker, by implementing the interface in section 8 |
| UI, the bot's model, asking the user to confirm deletes | Harness workers |

### Not included for now

The harness UI, user accounts, OCR for scanned files, and generating chat answers.

## 2. Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Language and framework | TypeScript (ES modules) on Node 24, with NestJS 12 for both MCP and the API |
| 2 | MCP SDK | `@modelcontextprotocol/server` v2 with `registerTool`. Never the old `server.tool()` |
| 3 | Embeddings | BGE-M3, running locally through Ollama |
| 4 | Privacy | Embedding never sends file text off the computer. The bot's model will probably be local too. If it is in the cloud, it sees whatever the tools return, and that is accepted |
| 5 | Database | PostgreSQL with pgvector. See [ADR 1](../../docs/adr/0001-postgres-with-pgvector.md). It is the default. The in-memory store is for tests and quick trials, only when chosen in the config |
| 6 | Languages | Hebrew and English, including mixed text, from day one |
| 7 | Users | One user and one shared library per computer. No accounts |
| 8 | File copies | We keep our own copy of every file. Deleting removes our copy, never the original |
| 9 | PDF reader | pdfium, with our own reading order for Hebrew (section 7) |
| 10 | Tools | pnpm, Vitest, ESLint, Prettier |

## 3. How it fits together

```
Harness UI  ── HTTP ──>  /api  ─┐
Bot (via harness) ─────>  /mcp ─┼─>  Library logic  ─┬─>  Store (PostgreSQL, or in memory)
Local tools ── stdio ──────────┘                     ├─>  Embedder (Ollama, BGE-M3)
                                                     └─>  File copies on disk
```

- The library logic knows nothing about HTTP or MCP. `/api`, `/mcp` and stdio are thin layers that check input, call it and format the result.
- The store and the embedder sit behind interfaces, so either can be replaced.
- **HTTP mode** (default) serves `/api` and `/mcp` from the same process, so a file uploaded in the UI is visible to the bot.
- **Stdio mode** opens no HTTP port. With the in-memory store, it has its own separate library.

### One server for each PostgreSQL library

- Only one server process, in either mode, uses a PostgreSQL library at a time. A second one refuses to start and says why. PostgreSQL holds the lock for as long as the server's connection lives, so nothing has to be cleaned up after a server is killed.
- Every change goes through the connection that has the lock. If it is lost, the server changes nothing until it has the library again. New changes wait up to 5 seconds for it and then return `LIBRARY_UNAVAILABLE`. Indexing waits as long as needed. Reading and searching still work if PostgreSQL can be reached.
- The server also refuses to start when the library has documents that were indexed with another embedding model than the one in the config. An empty library accepts any model.

### After a restart

With the PostgreSQL store, the library stays: document details, text and search data in the database, and file copies in the folder `filesFolder`. **The database and the folder belong together**, so they must be backed up, moved and deleted together. Making backups is not part of this server.

On start, before it accepts calls, the server looks for what the last run did not finish. It does not matter whether that run was stopped or killed.

| Found | What happens |
|---|---|
| A new file that was waiting or being indexed | It is indexed again from our copy, from the beginning. If Ollama is not running yet, it waits up to 5 minutes for it |
| The same, but our copy is missing or damaged | It is marked `failed` with `ORIGINAL_MISSING`. Adding the file again repairs it, under the same ID |
| A ready file that was being replaced | The old version stays in use, and the unfinished new one is dropped |
| A failed file or a failed replacement | Nothing changes |
| A copy that belongs to no file or to an old version, or an upload that was not added yet | It is removed. Links are not followed, and files that the library did not name itself stay |

If the server cannot connect to PostgreSQL when it starts, it exits and says how to fix it. It never uses the in-memory store instead.

With the in-memory store, the library starts empty on every start. File copies and saved text live in a temporary folder for that run. **Anything saved only in the library is lost on restart.** The folder is removed when the server stops. If the server was killed, the next start removes it. Users' original files are not touched.

## 4. Files

### Supported types

| Type | Location reported in results |
|---|---|
| Text, Markdown, code | Line range, and the heading path in Markdown |
| PDF | Page |
| Word (`.docx`) | Heading path and paragraph range, because the file does not store page numbers |
| Excel (`.xlsx`) | Sheet and row range |
| PowerPoint (`.pptx`), including speaker notes | Slide |

Not read yet: text inside images, charts and SmartArt, and Word headers and footers.

The list of code extensions is in the config. A file whose content does not match its extension is rejected.

### Limits

- Largest file: 50 MB (configurable).
- Office files are zip archives, so their unpacked size is limited too.
- A PDF without text returns `NO_TEXT_FOUND`, with a message that it may be scanned.
- Text files are read as UTF-8, or UTF-16 when marked as such. If a file is not valid UTF-8, we try the older Hebrew encoding Windows-1255 and add a warning to the result.

### Indexing order

Several files can be indexed at the same time, but the embedding model gets one batch of passages at a time. Files take turns: the one with the least work left goes first, and every fourth turn goes to the oldest one. So a short file does not wait for a long one, and a long file always finishes.

At most two files are read at once. If very much text is already waiting for the model, no new file is read until there is room.

### Allowed folders

`add_file` only reads inside the folders listed in the config. **The list starts empty**, so `add_file` returns `NO_ALLOWED_FOLDERS` until someone adds one.

1. Resolve the real path first, following symlinks and Windows junctions.
2. Reject it unless that real path is inside an allowed folder. Compare whole folder names, so `C:\docs-private` is not inside `C:\docs`.
3. Accept regular files only. Reject network paths and Windows alternate data streams (`file.txt:hidden`).
4. Copy the file into the library, then hash and read only that copy.

Copies are stored under the file ID, never under a name supplied by a user or the bot. UI uploads skip the folder check but keep the size and type checks.

### Adding the same file twice

| Case | Result |
|---|---|
| `add_file`: same path, same content | Nothing changes. Returns the existing file with `already_exists` |
| `add_file`: same path, changed content | Replaces the old version and keeps the ID. Returns `updated` |
| `add_file` or upload: different path, same content | Returns the existing file with `already_exists` and where it came from |
| Same name, different content, and a different path or an upload | Added as a separate file |
| The existing file is still being indexed | `add_file` waits for that same job. Upload returns the existing ID |
| The existing file failed earlier | Indexing is tried again under the same ID. Returns `updated` |

If replacing a file fails, the old version stays readable and searchable.

Files made by `save_text` are never merged with a user's file, even with the same content. `save_text` itself compares names, not content (section 5). Two files can therefore have the same content, and **the content hash must not be a unique key in the database**.

## 5. MCP tools

Every tool has input and output schemas and returns structured results. File IDs are UUIDs.

| Tool | Input | Returns |
|---|---|---|
| `add_file` | `path` | File details and `added`, `updated` or `already_exists` |
| `save_text` | `name`, `text`, `overwrite` (default `false`) | File details and `added` or `updated` |
| `list_files` | `page`, `page_size` (default 50, at most 200), `file_ids` (only these files) | Files with ID, name, type, size, status and dates |
| `read_file` | `file_id`, `page` (default 1) | Text, `page`, `total_pages`, `next_page`, and where the page starts and ends |
| `search_files` | `query`, `limit` (default 8, at most 20), `file_ids` (only these files) | Matching parts with file ID, file name, location, text and score |
| `delete_file` | `file_id` | ID and name of the deleted file |

- **`add_file`** waits until indexing finishes and sends MCP progress updates if the client asks for them. If the client disconnects, indexing continues. Calling it again waits for the same job.
- **`save_text`** waits until the text is indexed, like `add_file`. It accepts `.md` and `.txt` names without folders, up to 1 MB of text. An existing name returns `NAME_EXISTS` unless `overwrite` is true. Overwriting only works on files made by `save_text`, so the bot cannot replace a user's file. Names are compared without regard to upper or lower case.
- **`read_file`** returns about 10,000 characters per page and breaks at a line end where possible. Joining all pages gives the full extracted text, with nothing lost or repeated.
- **`delete_file`** takes an exact ID, never a name, and is marked as destructive. Deleting during indexing cancels the job, and the file must not reappear.

### Text in files is data

File text and file names may contain instructions written by someone else. Tool descriptions tell the model to treat them as data, and results keep them in their own labelled fields. This lowers the risk but cannot remove it, so the harness should still ask the user before destructive actions.

## 6. HTTP API

All routes need `Authorization: Bearer <token>`. Nest generates a Swagger page from the code.

| Call | What it does |
|---|---|
| `POST /api/files` | Upload one file (multipart field `file`). A new file returns `202` with its ID and `processing`. A duplicate returns `200` with the existing file and `already_exists` |
| `GET /api/files` | List files. Same paging as `list_files` |
| `GET /api/files/{id}` | File details and indexing progress |
| `GET /api/files/{id}/content?page=1` | Read text. Same result as `read_file` |
| `DELETE /api/files/{id}` | Delete. Same result as `delete_file` |

The UI in `barbot/` has its own contract, in [barbot/README.md](../../barbot/README.md). These calls follow it exactly and use the same library:

| Call | What it does |
|---|---|
| `GET`, `POST /api/documents` | List all, or upload several files. Refused files do not stop the others |
| `DELETE /api/documents/{id}` | Delete |
| `POST /api/documents/{id}/retry` | Index a failed file again from our copy |
| `POST`, `DELETE /api/documents/{id}/replacement` | Upload a new version, or cancel it |
| `PUT /api/documents/{id}/collections` | Choose the document's collections |
| `GET`, `POST /api/collections` | List or create collections |
| `PATCH`, `DELETE /api/collections/{id}` | Change or delete a collection |
| `GET /api/documents/{id}/content` | Download the original file |
| `GET /api/documents/{id}/passages` | The text by page, slide, sheet or heading |
| `GET /api/search?q=...&limit=8` | Search |
| `GET /api/storage` | Used and total space |

### Indexing progress

The harness calls `GET /api/files/{id}` about once a second:

```json
{
  "id": "6f1c0c1e-6f0e-4b0e-9b53-0d1f3c1a2b4d",
  "name": "נוהל עבודה.pdf",
  "type": "pdf",
  "size_bytes": 482113,
  "status": "processing",
  "progress": { "stage": "embedding", "percent": 60 },
  "error": null
}
```

- `status` is `processing`, `ready` or `failed`.
- `stage` is `extracting`, `chunking` or `embedding`.
- `percent` covers the whole job and never goes down.
- When `status` is `failed`, `error` has a code and a message.
- Only `ready` files can be read or searched.
- `warnings` lists things the user should know, such as pages without text.

## 7. Search

1. **Extract** the text with its locations.
2. **Split** it at natural boundaries (heading, slide, sheet, paragraph) into chunks of about 1,800 characters with about 250 characters of overlap. A chunk never crosses a PDF page, slide or sheet.
3. **Clean** a copy of each chunk for searching. Results always show the original text.
4. **Embed** each chunk together with its file name and heading.
5. **Search** by meaning and by words, 40 results from each. Word search ignores very common words such as `the` and `את`.
6. **Combine** the two lists with Reciprocal Rank Fusion (k = 60). The score is only for ordering results. It is not a percentage of confidence.

We tested this with BGE-M3 on 134 short texts and 34 questions in Hebrew and English, including questions in one language about text in the other. The right text was in the first three results for every question. Without ignoring common words, it was missing from the first three for 5 of them. Meaning alone did not find one exact ticket number in its first eight results. The test is `pnpm test:ollama`.

Search by meaning always returns the closest chunks, even when nothing answers the question. The bot must check that the text fits.

If Ollama is unavailable, search returns `EMBEDDING_UNAVAILABLE`. It does not quietly return word matches only.

### Hebrew

- The search copy has niqqud, cantillation marks and invisible direction marks removed. Quote marks (`״`, `׳`) and dashes, including the maqaf (`־`), are unified, and English is lower-cased. Queries are cleaned the same way.
- Word search matches parts of words, so `נוהל` finds `והנוהל`. Exact words rank above partial ones.
- Word search does not understand grammar, so `נוהל` may not match `נהלים`. Search by meaning is expected to help there.
- PDF libraries scramble Hebrew lines that contain numbers, English or brackets. We tested pdf.js and pdfium, and both did. We use pdfium only for the position of each letter and rebuild the reading order ourselves. This is tested on PDFs made by Edge and Word. Real files still need checking (ticket 13).

## 8. Contract for the DB worker

The DB worker implements this interface. The current version is in [src/library/store.ts](../src/library/store.ts), and [store-guide.md](store-guide.md) explains how to add a store and run the shared tests.

```ts
type Location =
  | { kind: 'lines'; from: number; to: number }
  | { kind: 'page'; page: number }
  | { kind: 'slide'; slide: number }
  | { kind: 'sheet'; sheet: string; fromRow: number; toRow: number }
  | { kind: 'section'; headings: string[]; fromParagraph: number; toParagraph: number };

interface FileRecord {
  id: string; // UUID
  name: string;
  type: 'text' | 'markdown' | 'code' | 'pdf' | 'docx' | 'xlsx' | 'pptx';
  origin: 'path' | 'upload' | 'saved_text';
  sourcePath: string | null; // real path, only for origin 'path'
  sizeBytes: number;
  sha256: string; // indexed, NOT unique
  status: 'processing' | 'ready' | 'failed';
  progress: { stage: 'extracting' | 'chunking' | 'embedding'; percent: number } | null;
  error: { code: string; message: string } | null;
  warnings: string[];
  createdAt: string; // ISO 8601, UTC
  updatedAt: string;
}

interface Chunk {
  id: string;
  fileId: string;
  position: number; // order in the file, from 0
  text: string; // original text, shown in results
  searchText: string; // cleaned text, used for word search
  location: Location;
  embedding: number[]; // 1024 numbers for BGE-M3
}

interface FileContent {
  sections: { text: string; location: Location }[]; // full text, no overlap
  chunks: Chunk[];
  embeddingModel: string;
}

interface ChunkHit {
  chunk: Omit<Chunk, 'embedding'>;
  fileName: string;
}

interface LibraryStore {
  whenWritable(): Promise<void>; // throws LIBRARY_UNAVAILABLE if the library stays lost
  createFile(file: FileRecord): Promise<void>;
  updateFile(id: string, changes: Partial<Omit<FileRecord, 'id'>>): Promise<void>; // ignores unknown IDs
  getFile(id: string): Promise<FileRecord | null>;
  findBySourcePath(path: string): Promise<FileRecord | null>;
  findByHash(sha256: string): Promise<FileRecord | null>; // oldest match, skips origin 'saved_text'
  findSavedTextByName(name: string): Promise<FileRecord | null>; // ignores case
  listFiles(offset: number, limit: number): Promise<{ files: FileRecord[]; total: number }>; // newest first

  /** Replaces all content and updates the record in one step. */
  commitContent(file: FileRecord, content: FileContent): Promise<void>;
  getSections(fileId: string): Promise<FileContent['sections']>;
  deleteFile(id: string): Promise<boolean>; // record, sections and chunks

  /** Both return the best match first, from 'ready' files only. */
  searchByMeaning(embedding: number[], limit: number): Promise<ChunkHit[]>; // cosine similarity
  searchByWords(terms: string[], limit: number): Promise<ChunkHit[]>; // cleaned terms, partial matches allowed

  close(): Promise<void>;
}
```

Rules every implementation must follow:

- `commitContent` is all or nothing. A search sees the old version or the new one, never a mix.
- `commitContent` fails if the file has been deleted, so a late job cannot bring it back.
- After `deleteFile`, no search returns that file's chunks.
- Vectors from different embedding models cannot be compared. Changing the model means indexing every file again. A store that keeps its data must refuse to open with another model.

## 9. Errors

Every error has a fixed code and a message that says what went wrong and what to do next. For example:

> `FILE_NOT_FOUND`: No file has the ID "abc". Call list_files to see valid IDs.

MCP tools return errors as a result with `isError: true`. The API returns `{ "error": { "code", "message" } }`.

| Code | HTTP | When |
|---|---|---|
| `INVALID_INPUT` | 400 | A value is missing or wrong |
| `UNAUTHORIZED` | 401 | The token is missing or wrong |
| `HOST_NOT_ALLOWED`, `ORIGIN_NOT_ALLOWED` | 403 | The call used an unknown address, or came from an unknown website |
| `ROUTE_NOT_FOUND` | 404 | The API has no such route |
| `PATH_NOT_ALLOWED` | n/a | The path is outside the allowed folders |
| `NO_ALLOWED_FOLDERS` | n/a | No folders are set in the config |
| `SOURCE_NOT_FOUND` | n/a | An allowed path has no file |
| `FILE_NOT_FOUND` | 404 | No library file has this ID |
| `PAGE_OUT_OF_RANGE` | 400 | The page does not exist. The message gives the valid range |
| `FILE_NOT_READY` | 409 | The file is still being indexed, or indexing failed |
| `NOT_FAILED` | 409 | A retry of a file that has not failed |
| `ORIGINAL_MISSING` | 410 | A download or retry of a file whose copy is gone. Also in the `error` field of a file that could not be indexed again after a restart |
| `NAME_EXISTS` | n/a | `save_text` was given a name already in use |
| `FILE_TOO_LARGE` | 413 | Over the size limit. The message gives the limit |
| `UNSUPPORTED_TYPE` | 415 | The type is not supported. The message lists those that are |
| `NO_TEXT_FOUND` | 422 | The file has no text and may be scanned |
| `PASSWORD_PROTECTED` | 422 | The file has a password |
| `EXTRACTION_FAILED` | 422 | The file is damaged, in an old Office format or took too long |
| `EMBEDDING_UNAVAILABLE` | 503 | Ollama or the model is missing. The message says how to fix it |
| `LIBRARY_UNAVAILABLE` | 503 | The server lost its connection to the PostgreSQL library. It tries again by itself |
| `INTERNAL_ERROR` | 500 | Anything unexpected. Details go to the log only |

"n/a" means the error only happens in MCP tools. When a tool's input does not fit its schema, the MCP SDK returns its own message without one of these codes. Problems found while indexing an upload appear in the file's `error` field, because the upload call has already returned.

`PATH_NOT_ALLOWED` does not reveal whether the file exists.

## 10. Security and logging

- The server listens on `127.0.0.1` only. In Docker it listens on all addresses of its container, but its port is not published, so only the other containers can reach it.
- `/api` and `/mcp` need the token. The server refuses to start in HTTP mode without one of at least 16 characters. The Swagger page needs no token, but calls made from it do. Stdio mode does not use a token.
- Both check the `Host` and `Origin` headers. Browser origins used by the harness are listed in the config.
- All logs go to stderr. Nest writes most log levels to stdout by default, so we need our own logger.
- Logs never contain file text, search queries or the token.

## 11. Config

The server reads `library.config.json` from the folder it is started in, or the file named in `LIBRARY_CONFIG`. It is not committed. A `library.config.example.json` is.

| Setting | Default |
|---|---|
| `allowedFolders` | `[]` |
| `maxFileSizeMb` | `50` |
| `codeExtensions` | A list of common code file types |
| `host` | `127.0.0.1`. Change it only in a container |
| `allowedHosts` | `[]`. Names besides localhost that callers may use |
| `port` | `3717` |
| `allowedOrigins` | `http://localhost:5173` and `http://localhost:5174`, the UI's dev server |
| `ollamaUrl` | `http://127.0.0.1:11434`. Only this computer or a Docker service is accepted |
| `embeddingModel` | `bge-m3` |
| `store` | `postgres`, which needs `LIBRARY_DATABASE_URL`. `memory` loses everything when the server stops |
| `filesFolder` | `library-files` in the `MCP-server` folder. Where our copies of the files are kept. A relative path starts at the config file. Not used by `memory` |

The token comes from the environment variable `LIBRARY_API_TOKEN`, so it is never saved in the repo. So does the PostgreSQL connection, `LIBRARY_DATABASE_URL`, because it has a password.

## 12. Defaults chosen while writing this spec

These were not discussed in the interview. Say so if you want any of them changed:

- Chunk size and overlap (section 7)
- The 1 MB limit for `save_text`, and not letting it overwrite users' files
- Trying Windows-1255 for older Hebrew text files
- Search failing, rather than using words only, when Ollama is unavailable
- The token coming from an environment variable
- Port 3717. Port 3000 is often taken by other programs
- Asking Ollama to keep the model loaded for 30 minutes, because loading it takes several seconds

## 13. Still open

- Real, non-sensitive Hebrew PDFs for ticket 13
- Which folders to allow, set per computer in the config

## 14. References

- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [MCP tools](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html), [HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.html), [Express](https://ts.sdk.modelcontextprotocol.io/v2/serving/express.html) and [progress](https://ts.sdk.modelcontextprotocol.io/v2/servers/logging-progress-cancellation.html)
- [BGE-M3 on Ollama](https://ollama.com/library/bge-m3)
