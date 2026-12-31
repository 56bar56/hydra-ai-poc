# File library server: tickets

These tickets build what is described in [spec.md](spec.md). Each one works end to end: when it is done, you can call it from outside the server and see the result.

**Every ticket is done when:**

- Its checks pass as automated tests that go through a real entrance (`/api`, `/mcp` or stdio).
- Lint, type check and all tests pass.
- Errors use the codes in spec section 9.
- Nothing except MCP messages goes to stdout in stdio mode.
- Swagger matches any API change.

**Status on 2026-12-30:** tickets 1 to 12 and 14 to 19 are built. Ticket 13 is on hold until we have real files.

| # | Ticket | Needs |
|---|---|---|
| 1 | Server starts and lists an empty library | - |
| 2 | Bot saves text and reads it back | 1 |
| 3 | User uploads a text file and follows its progress | 2 |
| 4 | Bot adds a text file from an allowed folder | 3 |
| 5 | Delete a file | 3 |
| 6 | Search by words, in Hebrew and English | 3 |
| 7 | Search by meaning, combined with words | 6 |
| 8 | Adding the same file twice | 4 |
| 9 | Word files | 7 |
| 10 | PDF files | 7 |
| 11 | Excel files | 7 |
| 12 | PowerPoint files | 7 |
| 13 | Check real Hebrew PDFs | 10 |
| 14 | Shared store tests for the DB worker | 5, 7, 8 |
| 15 | Guide and example client for the harness team | 5, 7 |
| 16 | Connect the real database | 14 |
| 17 | OCR for images in documents and scanned PDFs | 9, 10, 11, 12 |
| 18 | Read one image without adding it to the library | 17 |
| 19 | OCR documentation and config guidance | 17, 18 |

Tickets 4, 5 and 6 can be done in parallel after 3, and tickets 9 to 12 in parallel after 7. Ticket 18 can start after 17, and ticket 19 after 17 and 18.

---

## 1. Server starts and lists an empty library

Set up the NestJS project, config, token check and stderr logger. Add `list_files` on all three entrances, backed by an empty in-memory store.

- [x] `GET /api/files` with the token returns an empty list. Without it, the call returns `UNAUTHORIZED`.
- [x] An MCP client can connect to `/mcp`, see `list_files` and call it. Without the token it cannot.
- [x] The same tool works in stdio mode, and a test proves that stdout contains only MCP messages, including during startup.
- [x] The server listens on `127.0.0.1` only and rejects unknown `Host` and `Origin` headers on `/api` and `/mcp`.
- [x] Without a token set, HTTP mode refuses to start and says why.
- [x] The Swagger page opens, and the README explains how to install, run and test.

Notes: Vitest needs an SWC plugin for Nest's decorators. When mounting `/mcp`, pass on the request body that Nest has already parsed.

## 2. Bot saves text and reads it back

Add `save_text`, `read_file` and `GET /api/files/{id}/content`, with file copies in a temporary folder for each run.

- [x] Hebrew text saved through MCP reads back exactly the same through MCP and the API.
- [x] A long text comes back in pages. Joined together, they equal the original.
- [x] An existing name returns `NAME_EXISTS`. With `overwrite: true` the text is replaced and the ID stays the same.
- [x] Names with folders, `..` or other extensions are rejected.
- [x] Text just under 1 MB works, and text over 1 MB returns a clear error. Check that Nest's own request size limit does not block it first.
- [x] A wrong ID or page returns an error that says how to fix the call.

## 3. User uploads a text file and follows its progress

Add `POST /api/files` and `GET /api/files/{id}` with background indexing for text, Markdown and code. Chunks are created here. Embedding comes in ticket 7.

- [x] Upload returns an ID straight away, and polling shows progress up to `ready`.
- [x] The bot can read the uploaded file through `/mcp`.
- [x] A Hebrew file name is kept correctly. Upload libraries can garble these, so test it.
- [x] Files that are too large or of an unsupported type are rejected, and no partial copy is left behind.
- [x] UTF-8, UTF-16 and Windows-1255 Hebrew files are read correctly. Windows-1255 adds a warning.
- [x] A failed file shows `failed` with a code and a message.

## 4. Bot adds a text file from an allowed folder

Add `add_file` for text, Markdown and code, using the indexing from ticket 3.

- [x] A file in an allowed folder is added, and the tool returns once it is `ready`.
- [x] A client that asks for progress receives updates.
- [x] With no folders set, the tool returns `NO_ALLOWED_FOLDERS`.
- [x] Each of these is blocked, with its own test: `../`, a symlink or Windows junction that leaves the folder, a similarly named folder (`docs-private` next to `docs`), a network path, an alternate data stream and a directory.
- [x] `PATH_NOT_ALLOWED` is the same whether or not the file exists.
- [x] If the client disconnects, indexing still finishes.

## 5. Delete a file

Add `delete_file` and `DELETE /api/files/{id}`.

- [x] A deleted file disappears from the list, cannot be read, and its copy is removed from disk.
- [x] After deleting a file added from disk, the original is still there and unchanged.
- [x] Deleting during indexing cancels the job, and the file does not come back.
- [x] The tool is marked as destructive and accepts only an ID.
- [x] An unknown ID returns `FILE_NOT_FOUND`.

## 6. Search by words, in Hebrew and English

Add `search_files` and `GET /api/search` using words only.

- [x] Results include the file ID, file name, line range, original text and score.
- [x] `נוהל` finds `והנוהל`, and an exact match ranks higher.
- [x] Text with niqqud is found by a query without it. Different Hebrew quote marks and dashes match each other.
- [x] A query mixing Hebrew and English works, and English ignores upper and lower case.
- [x] No match returns an empty list, not an error. An empty query returns `INVALID_INPUT`.
- [x] Files that are still being indexed do not appear. If ticket 5 is done, neither do deleted files.

## 7. Search by meaning, combined with words

Add BGE-M3 through Ollama and combine both searches as described in spec section 7.

- [x] A question finds a relevant passage that shares no words with it, in Hebrew, in English and across the two languages.
- [x] An exact name or number is still found through word search.
- [x] Progress includes the `embedding` stage.
- [x] If Ollama is off, or the model is missing, the error says exactly what to run.
- [x] A non-local Ollama address in the config is refused.
- [x] Automated tests use a fake embedder. A separate command runs the first check against real Ollama.

Before starting: run `ollama pull bge-m3` (1.2 GB).

## 8. Adding the same file twice

Implement the table in spec section 4 for `add_file` and upload.

- [x] Every row in the table has a test.
- [x] After a changed file is added again, only the new text is found, and the ID is the same.
- [x] If the new version fails, the old one can still be read and searched.
- [x] Two identical uploads at the same moment create one file.

## 9. Word files

Support `.docx` in upload and `add_file`.

- [x] A Hebrew and English document can be added, read and searched.
- [x] Results show the heading path and paragraph range.
- [x] Text inside tables is included.
- [x] A damaged file, a file with the wrong extension and a zip that unpacks to a huge size each return a clear error.

## 10. PDF files

Support PDFs that contain text.

- [x] An English PDF and a simple Hebrew PDF can be added, read and searched, with the correct page numbers.
- [x] A PDF without text returns `NO_TEXT_FOUND`.
- [x] Damaged and password-protected PDFs return `EXTRACTION_FAILED` with the reason.
- [x] While a large PDF is being indexed, other API calls still respond. Extraction has a time limit.

The choice of PDF library is explained in spec section 7.

## 11. Excel files

Support `.xlsx`.

- [x] Results show the sheet name and row range.
- [x] Each chunk includes the header row, so its values make sense on their own.
- [x] Formulas show their saved value, and dates are readable.
- [x] Hebrew sheet names and cells work.
- [x] A sheet that is mostly empty but has a huge range does not slow the server down.

## 12. PowerPoint files

Support `.pptx`.

- [x] Results show the correct slide number, even when slides were reordered in PowerPoint.
- [x] Text boxes, tables and speaker notes are included.
- [x] Hebrew slides can be read and searched.

## 13. Check real Hebrew PDFs

Test 5 to 10 real, non-sensitive Hebrew PDFs. The 6 PDFs of the demo are used. The results are in [hebrew-pdf-check.md](hebrew-pdf-check.md). A person compared samples of them. **Still to do:** the three questions for each file.

- [x] For each file, a person confirms that the letters, words, numbers and mixed English are in the right order. They looked at samples. The faults that are left are in the results.
- [ ] Reversed text is fixed, or the file fails with a clear error. It is never saved silently in the wrong order.
- [ ] For each file, at least three real questions find the right page.
- [x] Results are written in `docs/hebrew-pdf-check.md`. The files are committed only if their owner agrees.

## 14. Shared store tests for the DB worker

Turn the rules in spec section 8 into a test suite that any store can run.

- [x] The in-memory store passes the suite.
- [x] The suite covers all-or-nothing replacement, deleting during indexing, duplicate hashes, partial Hebrew word matches and the order of results.
- [x] A deliberately broken store fails it.
- [x] Choosing a store takes one setting, and the server runs end to end with the chosen store.
- [x] `docs/store-guide.md` explains how to add a new store and run the tests.

The interface in the spec is enough for the DB worker to start before this ticket.

## 15. Guide and example client for the harness team

Write a short guide and a small runnable TypeScript example.

- [x] The example uploads a file, waits until it is `ready`, searches for it through `/mcp`, and deletes it.
- [x] The guide explains the token, polling, error codes, and connecting an MCP client to `/mcp`.
- [x] It says to allow a long timeout for `add_file`, to ask the user before `delete_file`, and to treat file text as data.
- [ ] Someone who did not build the server can run the example by following the guide.

## 16. Connect the real database

Add a PostgreSQL store. See [ADR 1](../../docs/adr/0001-postgres-with-pgvector.md).

- [x] The store passes the shared tests, and `"store": "postgres"` turns it on.
- [x] Files, saved text and search still work after a restart. File copies move from the temporary folder to a permanent one, set in the config.
- [x] Files that were still being indexed when the server stopped are indexed again automatically. If our copy is missing, the file is marked `failed`.
- [x] A second server process on the same library refuses to start and says why.
- [x] With a different embedding model than the library was built with, the server refuses to start and says why.

## 17. OCR for images in documents and scanned PDFs

Add local Tesseract OCR with configurable limits and language files prepared by `pnpm build`, and merge OCR text into Word, PowerPoint, Excel and PDF extraction at their existing locations with warnings.

- [x] `pnpm build` creates `ocr-data/` with `heb` and `eng` language data; OCR requires no external service, and no file leaves the computer.
- [x] DOCX paragraph/table images, PPTX slide images, XLSX drawing images (anchor row, first text row as context) and PDF image objects on text pages are read and merged at their document locations. Slide OCR comes after slide text, and PDF OCR text that repeats native text is discarded.
- [x] Scanned PDF pages are rendered and read at the page location. With OCR off, pages without text give the scanned-pages warning or `NO_TEXT_FOUND` explaining OCR is off.
- [x] Exclusions hold: OCR does not read vector text in charts or SmartArt, Word headers or footers, images in PowerPoint speaker notes/layouts/masters, or multi-page TIFF files.
- [x] OCR settings (`maxImageBytes`, `maxImagePixels`, `maxImagesPerDocument`, `imageTimeoutMs`, `minImageSide`, `pdfRenderScale`) and warnings cover recognized, empty, failed, unavailable, limit-skipped, too-large and PDF render-failure cases. OCR indexing has a 5-minute time limit.
- [x] OCR unavailable or missing language data gives `OCR_UNAVAILABLE` when no other text remains; a failed or timed-out image gives `OCR_FAILED` or a warning without losing native text.
- [x] Tests cover cleanup, per-image timeout, shutdown during OCR and failure warnings through the real entrance.

## 18. Read one image without adding it to the library

Add the `ocr_image` MCP tool for one-off reading by allowed path or inline image, with the configured OCR languages and limits.

- [x] Exactly one of `path` or `image` is accepted. Inline base64 or data URL input is capped at 4 MiB decoded; `path` must be inside allowed folders and respects `ocr.maxImageBytes`.
- [x] Optional `languages` must be a subset of configured languages. The result returns text, confidence and languages, and the image is not added to the library.
- [x] OCR failures return `OCR_UNAVAILABLE` when OCR is off, missing local language data or shutting down, `OCR_FAILED` for unreadable images or timeouts, and the existing input/path/size errors for bad input.
- [x] The tool is read-only, appears in `tools/list` over `/mcp` and stdio, and stdio stdout stays valid MCP JSON-RPC only.

## 19. OCR documentation and config guidance

Document OCR behavior, limits, warnings, tools and configuration without changing the UI or agent contract.

- [x] `docs/spec.md` removes OCR from "Not included", lists OCR locations and exclusions, documents limits/warnings, adds `ocr_image`, `OCR_UNAVAILABLE`/`OCR_FAILED` and the OCR config section.
- [x] `README.md` explains that `pnpm build` creates `ocr-data/`, OCR is local only and needs no external service, OCR text may contain mistakes (especially Hebrew/mixed text), standalone images use `ocr_image`, and scanned PDF indexing can take longer than two minutes.
- [x] Root `PROJECT_GUIDE.md` explicitly puts OCR in scope and removes the stale out-of-scope statement.
- [x] `barbot/` and `agent/` are unchanged because no UI/agent contract change is needed.
