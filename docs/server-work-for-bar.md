# What the UI needs from the MCP server

For Bar, and for Bar's coding agent. Start here. This page explains what is missing and why, and links to the two full descriptions.

## In short

The UI for two features from the [original spec](original-spec/spec.md) is built and tested. Neither works in the real app yet, because the MCP server does not have the calls they use.

| | Collections (F-04) | Document versions (F-05) |
|---|---|---|
| What users get | Group documents, such as "נהלי HR". A document can be in several collections | Replace a document with a newer file. The old text leaves search and answers |
| What the server needs | 5 calls | 2 calls and 3 document fields |
| In the app until then | The page opens, but says that collections cannot be loaded | Hidden. The UI shows it once documents have a `version` |
| UI code | In `main` | On the branch `feat/document-versions` |
| **Full description** | **[collections-api.md](collections-api.md)** | **[document-versions-api.md](document-versions-api.md)** |

Each description has the calls with examples, the rules, the error codes, the files that probably change, and a checklist.

## Why they matter

- **Versions are about trust.** Today, uploading a changed file adds a second document. Search finds both, so the assistant can answer from the old one.
- **Collections** keep a growing library in order. They are also the base for asking about one collection only (F-12), which comes later.

## Suggested order

1. **Collections.** All the calls are new, so nothing that works today changes, apart from one addition: deleting a document also removes it from its collections.
2. **Document versions.** This changes how files are indexed, so it needs more care. The server can already replace a file for `add_file` and keep the old version in use meanwhile. The work is to offer that for uploads and to report how it is going.

They are separate features, so use one branch and one pull request for each. Both change `library.ts`, `errors.ts` and `error.filter.ts`, so do one after the other to avoid conflicts.

## Things to know before you start

- **The types are the source of truth:** [barbot/src/api/types.ts](../barbot/src/api/types.ts). If you want something different, tell Fadi before you build it, because the UI must change too.
- **Nothing is broken now.** The new document fields are optional, so the server still compiles against the UI's types.
- **Send `version` last.** The replace button appears as soon as documents have it, so the calls must work by then.
- **There is a small working example** of all the calls in [barbot/mock/handler.ts](../barbot/mock/handler.ts). It is for tests only: it keeps everything in memory and does not index files.
- **No changes are needed** in the agent, the Vite proxy or the Docker proxy. They already send these calls to the MCP server.
- **Everything is lost on a restart**, as documents are today, until the database is ready. Both descriptions suggest columns and tables for it.

## How to check it

1. Go through the checklist at the end of each description.
2. Run `pnpm lint`, `pnpm typecheck` and `pnpm test` in `MCP-server/`.
3. Start everything as in the [README](../README.md) and try it:
   - **Collections:** the warning on the page is gone. Create a collection, add a document to it, and filter the documents by it.
   - **Versions:** upload a file, ask about it, and replace it with a changed file. In a new chat, the same question gets the new answer.

## Prompt for a coding agent

> Read `docs/server-work-for-bar.md` and `docs/collections-api.md`. Build the server side of collections in `MCP-server/`. Follow the rules and the checklist, and don't change `barbot/`. Run lint, type check and tests at the end.

For the second feature, use `docs/document-versions-api.md` instead.
