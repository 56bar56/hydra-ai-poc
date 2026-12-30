# MCP-server

A file library for our AI bot. Users upload files, and the bot can list, read and search them in Hebrew and English. It supports text, Markdown, code, PDF, Word, Excel and PowerPoint, and reads text from images in those files with local OCR.

- The UI in [barbot/](../barbot/) uses the **HTTP API** at `/api`.
- The bot uses **MCP** at `/mcp`.
- Local tools such as Claude Code can start it over **stdio**.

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

**The library is empty after every restart** until the real database is connected. Original files are never changed or deleted.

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

```sh
claude mcp add file-library -- node C:/path/to/hydra-ai-poc/MCP-server/dist/main.js --stdio
```

To use a config file in this mode, set `LIBRARY_CONFIG` to its full path.

## Develop

| Command            | What it does                                    |
| ------------------ | ----------------------------------------------- |
| `pnpm test`        | Builds and runs all tests. Does not need Ollama |
| `pnpm test:ollama` | Checks search by meaning with the real model    |
| `pnpm lint`        | Checks code and formatting                      |
| `pnpm typecheck`   | Checks types                                    |
| `pnpm format`      | Fixes formatting                                |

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
- [Database recommendation](docs/database.md) and [guide for adding a store](docs/store-guide.md)
