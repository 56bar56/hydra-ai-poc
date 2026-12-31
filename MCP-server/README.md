# MCP-server

A file library for our AI bot. Users upload files, and the bot can list, read and search them in Hebrew and English. It supports text, Markdown, code, PDF, Word, Excel and PowerPoint, and reads text from images in those files with local OCR.

- The UI in [barbot/](../barbot/) uses the **HTTP API** at `/api`.
- The bot uses **MCP** at `/mcp`.
- Local tools such as Claude Code connect to `/mcp` too, or start their own server over **stdio**.

## Start

You need Node 24, pnpm, [Ollama](https://ollama.com) and Docker for PostgreSQL. Run these commands in this folder (`MCP-server`).

```sh
ollama pull bge-m3
docker compose up -d --wait postgres
pnpm install
pnpm build
```

Copy `.env.example` to `.env`, and in it:

- set `LIBRARY_API_TOKEN` to a secret of at least 16 characters
- keep `LIBRARY_DATABASE_URL`, the connection to PostgreSQL. Its password is only for development on one computer

Then start the server. It creates or updates the tables by itself:

```sh
pnpm start
```

Environment variables with these names also work, and are used instead of the file when both are set.

### With a login

The shared token is only for development on one computer. To let people log in, set these **instead of** `LIBRARY_API_TOKEN`:

| Variable           | Meaning                                                 |
| ------------------ | ------------------------------------------------------- |
| `LOGIN_ISSUER`     | The login system, exactly as in the `iss` of its logins |
| `LOGIN_CLIENT_ID`  | Our app there. Logins for other apps are refused        |
| `LOGIN_KEYS_URL`   | The address of its public keys (`jwks_uri`)             |
| `LOGIN_LOGOUT_URL` | Optional. Where to end a login (`end_session_endpoint`) |

Every call to `/api` and `/mcp` then needs the ID token of a person as `Authorization: Bearer <token>`. If the login system does not answer, nobody is let in. The server refuses to start with both ways set, or with the shared token when `host` lets other computers in. [Docker Compose](../docker/README.md#log-in) sets all of this. The reasons are in [the decision](../docs/adr/0002-organisation-login.md).

The API documentation is at http://127.0.0.1:3717/docs. To use it with the UI, see [Connect the UI](docs/harness-guide.md#connect-the-ui-barbot).

## Where the library is kept

The library stays after a restart. It has two parts:

- **The PostgreSQL database** has the document details, their text and the search data.
- **The folder `filesFolder`** has our copies of the original files. By default it is `library-files` in this folder.

**They belong together.** Back up, move, restore or delete both together, while the server is stopped. On start, the server deletes copies in the folder that belong to no document in the database. So **never start it with this folder and another or an empty database**: that deletes the copies. The other way round, documents without their copy can be read and searched but not downloaded.

The server only deletes files that the library made in this folder. It never changes or deletes the users' original files.

When the server starts, it also finishes what was interrupted:

- A new document that was waiting or being indexed continues from its last saved progress. It waits up to 5 minutes for Ollama to start. If our copy of it is missing or damaged, it is marked `failed`.
- A document that was being replaced keeps its old version. Upload the new version again.

### Try it without a database

Set `"store": "memory"` in `library.config.json`. Everything is then kept in memory and a temporary folder, and **is lost when the server stops**. The server uses this store only when you choose it, never because PostgreSQL is missing.

### When the server refuses to start

- **It cannot connect to PostgreSQL.** Start PostgreSQL as shown above, or correct `LIBRARY_DATABASE_URL`.
- **It cannot save files.** Set `filesFolder` to a folder that the server may write to.
- **The library is in use by another server.** Only one server can use a library at a time, in HTTP or stdio mode. Many people and programs can use that one server together, so connect to it instead of starting a second one. After a server was killed, just start it again. If its whole computer crashed, wait a minute first.
- **The library was built with another embedding model.** Vectors from different models cannot be compared. Set `embeddingModel` back to the model named in the message, or empty the library as shown below and add the documents again.

If a running server loses its connection to PostgreSQL, it changes nothing until it has the library again. Until then, changes return `LIBRARY_UNAVAILABLE`, and indexing waits and then carries on.

### Empty the library

Stop the server and run this. It deletes everything in the development database, and the next start deletes the copies of the files:

```sh
docker compose exec postgres psql -U library -c "DROP TABLE IF EXISTS schema_version, collection_files, collections, sections, saved_progress, chunk_words, words, chunks, files"
```

## OCR

- `pnpm build` creates `ocr-data/` and copies the local Hebrew (`heb`) and English (`eng`) language files into it. Rebuild after installing dependencies or pulling changes that update those files.
- OCR is local only; no file leaves the computer. It requires no external service.
- OCR text may contain mistakes, especially with Hebrew and mixed Hebrew/English text. Files that include OCR text get a warning saying this.
- OCR reads images inside Word, Excel, PowerPoint and PDF files, and scanned PDF pages. Standalone image files are not added to the library; use the `ocr_image` MCP tool for one-off reading of an image by path or base64 data.
- OCR can make `read_file`, `add_file` or upload indexing take longer than two minutes for scanned PDFs. OCR indexing has a 5-minute limit.
- OCR is on by default and can be tuned or turned off in the `ocr` section of the config (see [section 11 of the spec](docs/spec.md#11-config) and [OCR settings](docs/spec.md#ocr-settings)). OCR does not read text in charts or SmartArt, Word headers or footers, images in PowerPoint notes/layouts/masters, or multi-page TIFF files.

## Settings

Copy `library.config.example.json` to `library.config.json` and edit it. The bot's `add_file` tool only works inside `allowedFolders`, which is empty by default, and `ocr_image` with a path uses the same folders. All settings, including OCR limits, are in [section 11 of the spec](docs/spec.md#11-config).

## Use it from Claude Code

Start the server with `pnpm start`, then connect Claude Code to it over `/mcp`, with your `LIBRARY_API_TOKEN`:

```sh
claude mcp add --transport http file-library http://127.0.0.1:3717/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Claude Code then uses the same library as the UI. Do not let it start a second server on a PostgreSQL library, because that one [refuses to start](#when-the-server-refuses-to-start).

Without a running server, Claude Code can start its own over stdio. `.env` is not read in this mode, so give it the database connection. To use a config file, also set `LIBRARY_CONFIG` to its full path.

```sh
claude mcp add file-library --env LIBRARY_DATABASE_URL=postgres://library:local-dev-only@127.0.0.1:5433/library -- node C:/path/to/hydra-ai-poc/MCP-server/dist/main.js --stdio
```

## Develop

The tests need PostgreSQL. Start it with `docker compose up -d --wait postgres`. They make their own databases and delete them, so they do not touch your library. To use another server, set `TEST_DATABASE_URL` to a user who may create databases.

| Command            | What it does                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `pnpm test`        | Builds and runs all tests. Does not need Ollama                                          |
| `pnpm test:ollama` | Checks search by meaning with the real model                                             |
| `pnpm bench`       | Measures how fast PostgreSQL searches. See [the first results](docs/search-benchmark.md) |
| `pnpm lint`        | Checks code and formatting                                                               |
| `pnpm typecheck`   | Checks types                                                                             |
| `pnpm format`      | Fixes formatting                                                                         |

## Docker

Build from this folder. The `barbot` build context supplies the UI contract types used by the type check while keeping the MCP-server context and `.dockerignore`.

```sh
docker build --build-context barbot=../barbot --target test -t hydra-mcp-ocr-test .
docker build --build-context barbot=../barbot -t hydra-mcp-ocr .
docker run --rm hydra-mcp-ocr node --input-type=module -e "import sharp from 'sharp'; console.log('sharp', sharp.versions.sharp)"
docker run --rm hydra-mcp-ocr node --input-type=module -e "import { access } from 'node:fs/promises'; await access('ocr-data/heb.traineddata.gz'); await access('ocr-data/eng.traineddata.gz'); console.log('models-ok')"
```

The test stage runs lint, type check and all tests on Linux, including the real OCR models. `ocr-data/` is created inside the image by `pnpm build`; host config and `.env` files are excluded by `.dockerignore`.

## Documents

- [Spec](docs/spec.md) and [tickets](docs/tickets.md)
- For the harness team: [guide](docs/harness-guide.md) and [all API calls](docs/api.md)
- [Guide for adding a store](docs/store-guide.md), and [why we use PostgreSQL](../docs/adr/0001-postgres-with-pgvector.md)
