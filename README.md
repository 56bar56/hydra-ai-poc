# hydra-ai-poc

Hydra POC by Aron, Fadi, Bar and Ethan.

Knowledge AI answers questions in Hebrew and English from uploaded files (`.docx`, `.xlsx`, `.pdf`, `.md`, `.pptx`) and links each answer to its source. It must run on a closed network, with no internet access at runtime.

**New to the project? Start with the [project guide](PROJECT_GUIDE.md).** It covers the decisions, open questions and what each part has to do. The [original spec and design](docs/original-spec/README.md) are kept for reference.

## Architecture

```
Browser ── UI (React) ──> agent loop ──> model (local, or online with an API key)
              │               │
              │ files, search │ MCP tools
              └──────> MCP server (NestJS) ──> DB
```

Only the MCP server talks to the DB.

## Parts

| Part | Folder | Owner | Status |
|---|---|---|---|
| UI | [barbot/](barbot/) | Fadi | Documents, Chat and Search screens work; other features wait for the server, see [docs/server-work-for-bar.md](docs/server-work-for-bar.md) |
| Agent loop: reads the config, calls the model, uses the MCP tools | [agent/](agent/) | Bar | First version works with a local model. Users can also choose other models |
| MCP server: upload, indexing, search, reading | [MCP-server/](MCP-server/) | Bar | Works with the UI; documents are kept in memory by default, and PostgreSQL can be turned on |
| DB: schema and preloaded knowledge | [MCP-server/src/stores/](MCP-server/src/stores/) | To be decided | The PostgreSQL store works, but is not the default yet. No preloaded knowledge |
| Docker Compose: runs everything with one command | [docker-compose.yml](docker-compose.yml), [docker/](docker/) | Bar | Works; includes PostgreSQL, which the MCP server does not use yet. No preloaded files |

## Run everything

With Docker, `docker compose up -d` starts all the parts. The first-time steps are in [docker/README.md](docker/README.md).

## Run the UI for development

Needs Node 22.12 or newer (or 20.19+).

1. Start the [MCP server](MCP-server/README.md#start), and the [agent](agent/README.md#start) for chat. The UI shows only real data.
2. Copy `barbot/.env.example` to `barbot/.env.local`, and set `BARBOT_API_TOKEN` to the server's `LIBRARY_API_TOKEN`.
3. Run:

   ```
   cd barbot
   npm install
   npm run dev
   ```

In PowerShell, use `npm.cmd` if `npm` is blocked.

## API between the UI and the backend

See [barbot/README.md](barbot/README.md) and [barbot/src/api/types.ts](barbot/src/api/types.ts). The MCP server implements the calls for files, search and storage. The [agent](agent/README.md) implements chat and token usage.

## Working together

Branch from `main`, one branch per feature (for example `feature/mcp-upload`), and open a pull request to merge.
