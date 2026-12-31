# Project guide

Read this before you start on any part of the project. It covers what we are building, what is decided, what is still open, and what each part has to do.

Last updated: 30 December 2026

## What we are building

Knowledge AI is an assistant that answers questions from an organisation's own files. A user uploads documents, asks a question in Hebrew or English, and gets an answer with links to the exact page, slide or sheet it came from.

**Trust is the main requirement.** Every claim needs a source the user can open. When the documents don't contain the answer, the assistant says so and does not guess.

This is a POC for a local demo.

## Where things stand

| Part                                                 | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI: layout, Hebrew/English, themes, Documents screen | Working with the MCP server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| UI: Chat screen                                      | Working with the agent loop                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| UI: Collections screen                               | Working with the MCP server. See [docs/collections-api.md](docs/collections-api.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| UI: Replacing a document with a new version          | Working with the MCP server. See [docs/document-versions-api.md](docs/document-versions-api.md)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| UI: Choosing which documents a question searches     | Working with the agent and the MCP server. See [docs/question-scope-api.md](docs/question-scope-api.md)                                                                                                                                                                                                                                                                                                                                                                                                                               |
| UI: Search screen                                    | Working with the MCP server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Login                                                | Works with Docker, see [docker/README.md](docker/README.md#log-in). Everyone who logs in can still do everything                                                                                                                                                                                                                                                                                                                                                                                                                      |
| UI: Members and roles                                | The screen is built, but hidden until the server supports roles. See [docs/members-api.md](docs/members-api.md)                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Feedback on answers                                  | Working with the MCP server, but always kept in memory. The table it needs is in [docs/answer-feedback.md](docs/answer-feedback.md)                                                                                                                                                                                                                                                                                                                                                                                                   |
| MCP server                                           | Working; the library stays after a restart. Local OCR reads images and scanned PDFs                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| API for files, search and storage                    | Implemented in the MCP server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| API for chat and token usage                         | Implemented in the agent loop; needs team review                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Agent loop                                           | First version works with a local model. Users can also choose other models                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Docker Compose                                       | Works for the UI, agent, MCP server, PostgreSQL and model. One extra command [loads demo documents](docker/README.md#load-the-demo-documents). See [docker/README.md](docker/README.md)                                                                                                                                                                                                                                                                                                                                               |
| Score with test questions                            | Works, with [25 questions](docker/score/README.md). On 30 December 2026, 13 of the 20 answerable ones were correct, and 15 in a second run, after a test question was corrected. The target is 16. All 5 unanswerable ones were correct both times. A third run, after a change to the app, had 16 and again all 5, so it reaches the target with nothing to spare. The model ran on the Mac outside Docker, and Claude wrote most of the marks after a person looked at the answers. See [the scores](docker/score/scores/README.md) |
| DB                                                   | The PostgreSQL store works and is the default. Our copies of the original files are in a folder that belongs to the database                                                                                                                                                                                                                                                                                                                                                                                                          |

Owners are listed in the [README](README.md#parts). Add your name when you take a part.

## Decided

- It runs on a **closed network**, with no internet access at runtime. Models, packages, fonts and Docker images must all be available locally. Online models are optional: the user connects them with an API key, and `onlineModels` in `agent/agent.config.json` must be empty on a closed network.
- The MCP server uses **NestJS** and the UI uses **React**.
- Only the MCP server talks to the DB.
- The DB is **PostgreSQL with pgvector**, so document details, text and vectors live in one place. Search combines vectors with keywords, because names, numbers and abbreviations need exact matches. See [ADR 1](docs/adr/0001-postgres-with-pgvector.md).
- Our copies of the original files are in a folder, not in the DB. The folder and the database **belong together**: back up, move and delete both together.
- The chat model is chosen in a **config file**. Any server with an OpenAI-compatible completions API should work.
- The **agent loop is its own service**, separate from the MCP server. It cannot run in the browser, which can't read the config file safely and would expose the model's API key.
- The browser uses one address. The web server sends `/api/chat`, `/api/usage` and `/api/models` to the agent, and the rest of `/api` to the MCP server.
- With Docker, the models run in **Ollama**, as part of Docker Compose. On a Mac, one setting moves only the chat model to an Ollama on the Mac itself, because Docker cannot use the graphics chip. See [docker/README.md](docker/README.md#use-the-graphics-chip-of-a-mac).
- The **MCP server reads the documents itself**, without a separate Python service. How it reads Hebrew PDFs is in [its spec](MCP-server/docs/spec.md#hebrew).
- Supported files: `.docx`, `.xlsx`, `.pdf`, `.md`, `.pptx`.
- OCR is in scope: images inside supported documents and scanned PDF pages are read locally with Tesseract (`tesseract.js`) inside the MCP server. `pnpm build` prepares local language files in `ocr-data/`; OCR requires no external service, and no file leaves the computer. The bot can also read one image without adding it to the library with the `ocr_image` MCP tool. Standalone image files are not added to the library, and OCR text may contain mistakes, especially with Hebrew and mixed text.
- Hebrew and English are both supported, in the interface and in the documents.
- With Docker, people **log in with the organisation's login system**, through OpenID Connect. A test login server with made-up people is included. The login only says who someone is; roles and workspaces are planned in [issue #17](https://github.com/56bar56/hydra-ai-poc/issues/17). Development on one computer needs no login. See [the decision](docs/adr/0002-organisation-login.md).
- Everything starts with one `docker compose` command, including a model. This command loads no documents.
- The **demo documents** are loaded with `docker compose --profile demo up -d`, through the normal login and upload. They are public documents whose licence allows it. The files are never committed: [docker/demo/documents.json](docker/demo/documents.json) has their links, checksums and licences. It has the 10 documents that we chose, and [this page](MCP-server/docs/hebrew-pdf-check.md) says how well each one is read.

## Proposed, not agreed yet

- **Embedding model:** a local multilingual one, such as BGE-M3. Changing it later means re-indexing every file.
- **Search speed:** the target of 300 ms with 200,000 chunks is [not met](MCP-server/docs/search-benchmark.md). Word search meets it, search by meaning does not. Decide about an HNSW index for search by meaning.
- **Limits:** 50 MB per file. Excel files are searched as text, with no calculations. OCR covers images in Word, Excel, PowerPoint and PDF files plus scanned PDF pages, but not vector text in charts/SmartArt, Word headers/footers, images in PowerPoint notes/layouts/masters, or multi-page TIFF files; the OCR limits are configurable in the MCP server config.

## Open questions

1. **Which computer runs the demo?** Until this is decided, assume a Mac with an M2 Pro and 32 GB. Docker on a Mac can't use the graphics chip, so the chat model runs outside Docker there. The computer limits which model we can use, and small models can be weak at Hebrew and at calling tools, so test this early.

## How a question gets answered

1. The UI sends the conversation to the agent loop.
2. The agent loop calls the model, which uses the MCP tools to search the knowledge base.
3. The MCP server returns passages, each with its document and location.
4. The model writes an answer from those passages, with markers such as `[1]`.
5. The agent loop checks that each quote really appears in its source, then streams the answer and citations to the UI.

## What each part has to do

The exact requests and responses are in [barbot/README.md](barbot/README.md), and the types are in [barbot/src/api/types.ts](barbot/src/api/types.ts).

### MCP server

- Serve the HTTP endpoints for upload, list, retry, delete, download, passages, search and storage. File uploads use normal HTTP, not MCP tools.
- Offer MCP tools for the agent. Suggested: `search_knowledge`, `read_document` and `list_documents`. Leave deletion out, so the model can't remove files by itself.
- Answer an upload straight away and process the file in the background. The UI checks the status by polling.
- Give a clear reason when a file fails: `password_protected`, `unreadable` or `internal`.
- Read images in supported documents and scanned PDFs with local OCR, report OCR warnings and failures clearly, and expose `ocr_image` for reading one image without adding it to the library.
- Return `/passages` in document order, without repeating text where indexed chunks overlap.

### DB

- Store the **page, slide, sheet or heading** with every piece of text from the start. Citations depend on it, and adding it later means re-indexing.
- Deleting a document must also delete its text and vectors.
- Report used and total space for the storage meter.

### Agent loop

- Read the model address, model name, instructions and allowed tools from the config file.
- Implement the chat API, including the "not found" result.
- Build citations ourselves. We can't rely on one provider's citation feature, because any model may be used.
- Count tokens and provide the totals for `GET /api/usage`.

### Docker Compose

- Start the UI, agent loop, MCP server, DB and model with one command.
- Serve the built UI and `/api` from the same address. The proxy to `/api` in `barbot/vite.config.ts` exists only in development, not in the build.
- Work offline once the images and models have been copied over.

### UI

Chats are saved only in the browser, separately for each person, and are deleted when the person logs out or is removed from the workspace. Someone who closes the browser without logging out leaves them on that computer. Saving them in the DB is for later, after workspaces ([#19](https://github.com/56bar56/hydra-ai-poc/issues/19)).

## Working on the UI

Setup steps are in the [README](README.md#run-the-ui-for-development). Run these in `barbot/`:

| Command         | What it does                                                          |
| --------------- | --------------------------------------------------------------------- |
| `npm run dev`   | Starts the UI. The MCP server must be running, and the agent for chat |
| `npm test`      | Runs the tests                                                        |
| `npm run build` | Checks types and builds                                               |

The folder is called `barbot`, the UI's earlier name.

| Path in `barbot/`     | What's there                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `src/api/types.ts`    | The data formats shared with the backend                                                            |
| `src/api/client.ts`   | Every request the UI makes                                                                          |
| `src/documents.tsx`   | The document list and running uploads                                                               |
| `src/chats.tsx`       | The chats and running answers                                                                       |
| `src/savedChats.ts`   | Saving the chats in the browser                                                                     |
| `src/pages/`          | One file per screen                                                                                 |
| `src/components/`     | Shared pieces of the interface                                                                      |
| `src/translations.ts` | All interface text; a missing translation fails the type check                                      |
| `src/styles.css`      | Colours and layout; use `inline-start` and `inline-end`, not left and right, so both languages work |
| `mock/`               | A backend with sample data, used only by the tests                                                  |

The UI has no fake data. Chat and token usage need the [agent](agent/README.md).

## Risks to test early

- **Hebrew PDFs.** Extracted text can come out reversed or broken. Test about 10 real files before building on an extraction library.
- **Hebrew search.** Prefixes such as ו, ה, ב and ל are attached to words, so exact keyword matching misses results.
- **OCR accuracy.** OCR text, especially Hebrew and mixed Hebrew/English text, can contain mistakes. Check real scanned files before relying on OCR for the demo.
- **The local model.** Check its Hebrew answers, tool calls and speed on the demo computer.

## The demo should show

The steps, the exact questions and the expected answers are in the [demo script](docs/presentation/demo-script.md). These targets are adapted from the [original spec](docs/original-spec/spec.md):

- A 50-page text PDF is ready within 2 minutes. Scanned PDFs that use OCR may take longer.
- An answer starts within 3 seconds. This target assumed a cloud model, so check it against the local one.
- Every claim has a citation that opens the right passage.
- A question about a presentation cites the correct slide.
- A question the documents can't answer gets "not found".
- A file that fails shows the reason.
- At least 16 of 20 test questions are answered correctly, with the right page.

The full spec (in Hebrew) and the design files are in [docs/original-spec/](docs/original-spec/README.md). Where they differ from this guide, follow the guide.

## How we work

- Branch from `main`, with one branch per feature, and open a pull request to merge.
- If you change the API, update `types.ts`, the test backend in `mock/` and `barbot/README.md` in the same pull request, and tell the team.
- When a decision is made, move it to "Decided" here.
- Never commit API keys or sensitive documents.
