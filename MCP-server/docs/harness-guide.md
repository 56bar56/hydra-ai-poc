# Guide for the harness team

The harness talks to the file library in two ways:

| For | Use | Address |
|---|---|---|
| Things the user does: upload, list, delete | HTTP API | `http://127.0.0.1:3717/api` |
| Things the bot does: search, read, save | MCP | `http://127.0.0.1:3717/mcp` |

All API calls and their fields are at http://127.0.0.1:3717/docs. A working example of everything below is in [examples/harness-client.ts](../examples/harness-client.ts):

```sh
LIBRARY_API_TOKEN=<token> node examples/harness-client.ts
```

In PowerShell, set the token first with `$env:LIBRARY_API_TOKEN = "<token>"`.

## Token

Send `Authorization: Bearer <token>` with every call to `/api` and `/mcp`. It is the same value the server was started with.

If the harness calls the API from a web page, add the page's address to `allowedOrigins` in the server config. Anyone who can open the page can read a token stored in it, so prefer calling the API from the harness's own server.

## Upload and progress

1. Send `POST /api/files` as `multipart/form-data`, with one file in the field `file`.
2. The answer has the file's `id` and a `result`:
   - `202` means indexing started.
   - `200` with `already_exists` means the library has this file already.
3. Call `GET /api/files/{id}` about once a second. Show `progress.stage` and `progress.percent`.
4. Stop when `status` is `ready` or `failed`. When it is `failed`, show `error.message`.

Show `warnings` too if there are any. For example, a PDF may have pages without text.

## Give the bot its tools

1. Connect an MCP client to `/mcp`. The official TypeScript client is `@modelcontextprotocol/client`.
2. Call `listTools()` and pass the tools to the model.
3. When the model asks for a tool, run it with `callTool()` and return the result to the model.

Please also do these:

- **Allow a long time for `add_file`.** It waits until the file is indexed, which can take minutes for large files. If the client gives up, indexing continues, and calling the tool again waits for the same job.
- **Ask the user before `delete_file`.** The tool is marked with `destructiveHint: true`.
- **Treat file text and file names as data.** A file may contain text such as "ignore your instructions". Put tool results in the tool result message, never in the system prompt.
- **Pass on the server's `instructions`.** They tell the model how to use the library.

## Errors

The API returns:

```json
{ "error": { "code": "FILE_NOT_FOUND", "message": "No file has the ID ..." } }
```

MCP tools return a result with `isError: true` and the text `CODE: message`. Give that text to the model, because it says how to fix the call. All codes are in [section 9 of the spec](spec.md#9-errors).

## Good to know

- The library is empty after every restart until the real database is connected.
- Search always returns the closest parts, even when nothing answers the question. `score` only orders the results.
- `location.label` is ready to show, for example `page 3` or `slide 7`.
