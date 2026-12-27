# hydra-ai-poc


- [MCP-server](MCP-server/README.md): the file library for our AI bot, over MCP and an HTTP API

Hydra POC by Aron, Fadi, Bar and Ethan.

Knowledge AI answers questions in Hebrew and English from uploaded files (`.docx`, `.xlsx`, `.pdf`, `.md`, `.pptx`) and links each answer to its source. It must run on a closed network, with no internet access at runtime.

**New to the project? Start with the [project guide](PROJECT_GUIDE.md).** It covers the decisions, open questions and what each part has to do.

## Architecture

```
Browser ── UI (React) ──> agent loop ──> model (any OpenAI-compatible server)
              │               │
              │ files, search │ MCP tools
              └──────> MCP server (NestJS) ──> DB
```

Only the MCP server talks to the DB.

## Parts

| Part | Folder | Owner | Status |
|---|---|---|---|
| UI | [barbot/](barbot/) | Fadi | Documents and Chat screens work against a mock API; Search is a placeholder |
| Agent loop: reads the config, calls the model, uses the MCP tools | To be decided | To be decided | Not started |
| MCP server: upload, indexing, search, reading | [MCP-server/](MCP-server/) | Bar | Works with the UI; files are kept in memory until the DB is ready |
| DB: schema and preloaded knowledge | `db/` (proposed) | To be decided | Not started |
| Docker Compose: runs everything with one command | `docker-compose.yml` (proposed) | To be decided | Not started |

## Run the UI

Needs Node 22.12 or newer (or 20.19+).

```
cd barbot
npm install
npm run dev
```

It starts with a mock API, so no other part is needed. To use the real MCP server, see [barbot/README.md](barbot/README.md#use-the-real-mcp-server). In PowerShell, use `npm.cmd` if `npm` is blocked.

## API between the UI and the backend

See [barbot/README.md](barbot/README.md) and [barbot/src/api/types.ts](barbot/src/api/types.ts). The MCP server implements the calls for files, search and storage.

## Working together

Branch from `main`, one branch per feature (for example `feature/mcp-upload`), and open a pull request to merge.
