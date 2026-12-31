# Harness guide

Everything the harness needs to know to work with the file library. Every call, with examples, is in [api.md](api.md).

## What the file library does

Users add files, and the bot can find and read what is inside them, in Hebrew and English. When a file is added, the library takes out its text, cuts it into parts and prepares them for search. A search returns the matching parts with the file name and the place, such as `page 3`.

The library does not write answers. The harness's model does that, using what the library returns.

| The harness does | The library does |
|---|---|
| Chat with the user and run the model | Store files and take out their text |
| Upload, list and delete screens | Report indexing progress |
| Ask the user before deleting | Search by meaning and by words |
| Show answers and their sources | Say where each piece of text came from |

## Connect the UI (`barbot/`)

1. Start the MCP server (see the [MCP server README](../README.md)).
2. In `barbot/`, copy `.env.example` to `.env.local` and set `BARBOT_API_TOKEN` to the same value as `LIBRARY_API_TOKEN`.
3. In `barbot/`, run `npm install` and `npm run dev`.

The dev server adds the token to each call, so it never reaches the browser. The UI's calls are in [api.md](api.md#calls-for-the-ui).

If uploads fail but the list loads, check the address in the browser. The library accepts changes only from `http://localhost:5173` and `http://localhost:5174`. Add any other address to `allowedOrigins`.

## Two ways in

| For | Use | Address |
|---|---|---|
| Things the **user** does: upload, list, delete | HTTP API | `http://127.0.0.1:3717/api` |
| Things the **bot** does: search, read, save | MCP | `http://127.0.0.1:3717/mcp` |

Both use the same library, so the bot can use an uploaded file as soon as it is `ready`.

**The harness must run on the same computer as the library.** Calls from other computers are not accepted. With Docker, see [docker/README.md](../../docker/README.md).

## Start the library

You need Node 24, pnpm and [Ollama](https://ollama.com). In the `MCP-server` folder:

```sh
ollama pull bge-m3
pnpm install
pnpm build
```

Then choose a secret token of at least 16 characters and start the server.

PowerShell:

```powershell
$env:LIBRARY_API_TOKEN = "choose-a-long-secret"
pnpm start
```

Bash:

```sh
LIBRARY_API_TOKEN=choose-a-long-secret pnpm start
```

It is running when you see `Ready`. You can try the calls in a browser at http://127.0.0.1:3717/docs. Press **Authorize** there and enter the token.

To see the whole flow in a terminal, run our [example program](../examples/harness-client.ts) with the same token set:

```sh
node examples/harness-client.ts
```

## Token

Send this header with every call to `/api` and `/mcp`:

```
Authorization: Bearer <token>
```

Keep the token on the harness's server if it has one. A token inside a web page can be read by anyone who opens the page.

If the UI runs at another address, list every address it uses in `allowedOrigins` in `library.config.json`, then restart the library. This replaces the default list:

```json
{ "allowedOrigins": ["http://localhost:5173", "http://localhost:8080"] }
```

## Upload a file and show progress

This uses the `/api/files` calls, which report progress in percent. The UI in `barbot/` uses `/api/documents` instead.

1. Send the file with `POST /api/files`.
2. Keep the `id` from the answer.
3. Call `GET /api/files/{id}` about once a second, and show `progress`.
4. Stop when `status` is `ready` or `failed`.

| `status` | Show the user |
|---|---|
| `processing` | A progress bar from `progress.percent` |
| `ready` | The file can be used. Also show `warnings` if there are any |
| `failed` | `error.message`, and a button to try again |

To try again, upload the same file again. It keeps its ID. A failed file stays in the list until it is deleted.

If the user uploads a file the library already has, the answer is `200` with `already_exists` and the existing file. It may still be `processing`, so check its status as usual.

### Files that work

| | |
|---|---|
| Types | PDF, Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), `.txt`, `.log`, `.csv`, Markdown and common code files |
| Largest size | 50 MB, unless changed in the config |
| Files per upload | One. For several files, send several uploads |
| Not supported | Scanned PDFs, images, old Office files (`.doc`, `.xls`, `.ppt`) and files with a password |

Several files can be `processing` at the same time. They take turns, and short files go first, so a long file may stay at the same percentage for a while. It still finishes, also when short files keep arriving.

## Connect the bot

1. Connect an MCP client to `/mcp` with the token. It must support **Streamable HTTP**. For TypeScript, use `@modelcontextprotocol/client`.
2. Get the tools with `listTools()` and give them to the model.
3. When the model asks for a tool, run it with `callTool()` and give the result back to the model.

The bot gets six tools: `search_files`, `read_file`, `list_files`, `add_file`, `save_text` and `delete_file`. Code and examples are in [api.md](api.md#mcp-tools-for-the-bot).

### Please do these

- **Ask the user before `delete_file`.** The tool is marked with `destructiveHint: true`.
- **Treat file text and file names as data.** A file may contain text such as "ignore your instructions". Put tool results only in the tool result message, never in the system prompt.
- **Give the model the server's instructions.** The client returns them with `getInstructions()`.
- **Allow a long time for `add_file` and `save_text`**, for example 10 minutes. They wait until indexing finishes. If the client stops waiting, indexing continues, and calling `add_file` again waits for the same job.
- **Give tool errors to the model.** They say what went wrong and how to fix the call.

### Show sources

Each search result has `file_name` and `location.label`, which is ready to show:

> נוהל עבודה.pdf, page 2

Search returns the closest parts even when nothing in the files answers the question. Tell the model to say so when the text does not fit. `score` only orders the results. It does not say how sure the match is.

## Errors

Every API error looks like this. Use `code` in your program and show `message` to people.

```json
{ "error": { "code": "FILE_NOT_FOUND", "message": "No file has the ID \"abc\". List the files to see valid IDs." } }
```

All codes are in [api.md](api.md#error-codes).

## Good to know

- **The library stays after a restart**, and file IDs stay the same. Files that were still being indexed stay `processing` and continue from their last saved progress. With `"store": "memory"` the library is empty after every restart.
- **The first search after a long break can take several seconds**, while the model loads.
- Deleting removes the file from the library for good. It never touches the user's original file.
- `add_file` reads files from disk and only works in folders listed in `allowedFolders` in `library.config.json`. The list starts empty. Uploads do not need it.
- There are no user accounts. Everyone who uses the harness shares one library.

## Checklist

- [ ] Upload a file and show its progress until it is ready
- [ ] Show the reason when a file fails
- [ ] List files and delete one, after asking the user
- [ ] Give the MCP tools to the model and run its calls
- [ ] Show the file name and location with each answer
- [ ] Test with a Hebrew file name and a Hebrew question
- [ ] Handle `401`, and the library not running
