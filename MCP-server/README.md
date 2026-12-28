# MCP-server

A file library for our AI bot. Users upload files, and the bot can list, read and search them in Hebrew and English. It supports text, Markdown, code, PDF, Word, Excel and PowerPoint.

- The UI in [barbot/](../barbot/) uses the **HTTP API** at `/api`.
- The bot uses **MCP** at `/mcp`.
- Local tools such as Claude Code connect to `/mcp` too, or start their own server over **stdio**.

## Start

You need Node 24, pnpm and [Ollama](https://ollama.com). Run these commands in this folder (`MCP-server`).

```sh
ollama pull bge-m3
pnpm install
pnpm build
```

Set a secret token of at least 16 characters: copy `.env.example` to `.env` and write it there. Then start the server:

```sh
pnpm start
```

The environment variable `LIBRARY_API_TOKEN` also works, and is used instead of the file when both are set.

The API documentation is at http://127.0.0.1:3717/docs. To use it with the UI, see [Connect the UI](docs/harness-guide.md#connect-the-ui-barbot).

**The library is empty after every restart**, because it is kept in memory by default. Original files are never changed or deleted.

## Use PostgreSQL

1. Start PostgreSQL with pgvector. It needs Docker, but no other part of the project:

   ```sh
   docker compose up -d --wait postgres
   ```

2. Set the connection in `.env`. The line is ready in `.env.example`:

   ```
   LIBRARY_DATABASE_URL=postgres://library:local-dev-only@127.0.0.1:5433/library
   ```

   This password is only for development on one computer. In stdio mode `.env` is not read, so set the environment variable there.

3. Set `"store": "postgres"` in `library.config.json` and start the server. It creates or updates the tables by itself.

**Not ready for real use yet.** Documents stay in the database after a restart, but our copies of the original files do not, so downloading one or retrying a failed one returns `ORIGINAL_MISSING`. Documents that were still being indexed stay `processing`.

### When the server refuses to start

- **The library is in use by another server.** Only one server can use a library at a time, in HTTP or stdio mode. Many people and programs can use that one server together, so connect to it instead of starting a second one. After a server was killed, just start it again. If its whole computer crashed, wait a minute first.
- **The library was built with another embedding model.** Vectors from different models cannot be compared. Set `embeddingModel` back to the model named in the message, or empty the library as shown below and add the documents again.

If a running server loses its connection to PostgreSQL, it changes nothing until it has the library again. Until then, changes return `LIBRARY_UNAVAILABLE`, and indexing waits and then carries on.

### Empty the library

Stop the server and run this. It deletes everything in the development database:

```sh
docker compose exec postgres psql -U library -c "DROP TABLE schema_version, collection_files, collections, sections, chunks, files"
```

## Settings

Copy `library.config.example.json` to `library.config.json` and edit it. The bot's `add_file` tool only works inside `allowedFolders`, which is empty by default. All settings are in [section 11 of the spec](docs/spec.md#11-config).

## Use it from Claude Code

Start the server with `pnpm start`, then connect Claude Code to it over `/mcp`, with your `LIBRARY_API_TOKEN`:

```sh
claude mcp add --transport http file-library http://127.0.0.1:3717/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Claude Code then uses the same library as the UI. Do not let it start a second server on a PostgreSQL library, because that one [refuses to start](#when-the-server-refuses-to-start).

Without a running server, Claude Code can start its own over stdio. To use a config file in this mode, set `LIBRARY_CONFIG` to its full path.

```sh
claude mcp add file-library -- node C:/path/to/hydra-ai-poc/MCP-server/dist/main.js --stdio
```

## Develop

The tests need PostgreSQL. Start it with `docker compose up -d --wait postgres`. They make their own databases and delete them, so they do not touch your library. To use another server, set `TEST_DATABASE_URL` to a user who may create databases.

| Command            | What it does                                    |
| ------------------ | ----------------------------------------------- |
| `pnpm test`        | Builds and runs all tests. Does not need Ollama |
| `pnpm test:ollama` | Checks search by meaning with the real model    |
| `pnpm lint`        | Checks code and formatting                      |
| `pnpm typecheck`   | Checks types                                    |
| `pnpm format`      | Fixes formatting                                |

## Documents

- [Spec](docs/spec.md) and [tickets](docs/tickets.md)
- For the harness team: [guide](docs/harness-guide.md) and [all API calls](docs/api.md)
- [Database recommendation](docs/database.md) and [guide for adding a store](docs/store-guide.md)
