# What the UI needs from the server side

**Done on 28 December 2026:** all three features is now in `MCP-server/` and `agent/`. This page only explains how it was planned.

For Bar, and for Bar's coding agent. Start here. This page explains what is missing and why, and links to the three full descriptions and to code that is ready to use.

## The fastest way

**[server-implementation.md](server-implementation.md) has complete, tested code for all three features**, with a command to apply it. It is a proposal that nobody has added to the server yet. Review it, apply it on your own branch, and change what you like.

If you would rather write it yourself, read its [list of traps](server-implementation.md#traps-this-code-avoids) first. Two of them are not visible from the API: the server does not read JSON bodies today, and cancelling a new version can break the next one.

## In short

The UI for three features from the [original spec](original-spec/spec.md) is built and tested. None of them works in the real app yet, because the server side is missing.

| | Collections (F-04) | Document versions (F-05) | Question scope (F-12) |
|---|---|---|---|
| What users get | Group documents, such as "נהלי HR". A document can be in several collections | Replace a document with a newer file. The old text leaves search and answers | Ask about one collection, or about chosen documents |
| Where the work is | MCP server | MCP server | MCP server and agent |
| What is needed | 5 calls | 2 calls and 3 document fields | A file filter in the search tools, and 2 optional fields in the agent's API |
| In the app until then | The page opens, but says that collections cannot be loaded | Hidden. The UI shows it once documents have a `version` | Hidden. The UI shows it once the agent sends `canLimitDocuments` |
| **Full description** | **[collections-api.md](collections-api.md)** | **[document-versions-api.md](document-versions-api.md)** | **[question-scope-api.md](question-scope-api.md)** |

The UI code of all three is finished. Each description has the calls with examples, the rules, the error codes, the files that probably change, and a checklist.

## Why they matter

- **Versions are about trust.** Today, uploading a changed file adds a second document. Search finds both, so the assistant can answer from the old one.
- **Collections** keep a growing library in order.
- **Question scope** keeps answers to the right files, for example only the HR procedures. It works without the collections calls, because the UI sends document IDs.

## Suggested order, if you build them one by one

1. **Collections.** All the calls are new, so nothing that works today changes, apart from one addition: deleting a document also removes it from its collections.
2. **Document versions.** This changes how files are indexed, so it needs more care. The server can already replace a file for `add_file` and keep the old version in use meanwhile. The work is to offer that for uploads and to report how it is going.
3. **Question scope.** It does not depend on the other two, so it can also come first.

They are separate features, so use one branch and one pull request for each. All of them change `library.ts`, so do one after the other to avoid conflicts.

## Things to know before you start

- **The types are the source of truth:** [barbot/src/api/types.ts](../barbot/src/api/types.ts). If you want something different, tell Fadi before you build it, because the UI must change too.
- **Nothing is broken now.** The new document fields are optional, so the server still compiles against the UI's types.
- **Send `version` and `canLimitDocuments` last.** The UI shows each feature as soon as it sees the field, so the rest must work by then.
- **There is a small working example** of all the calls in [barbot/mock/handler.ts](../barbot/mock/handler.ts). It is for tests only: it keeps everything in memory and does not index files.
- **The proxies need no changes.** The Vite and Docker proxies already send every call to the right server. Only question scope changes the agent.
- **Everything is lost on a restart**, as documents are today, until the database is ready. The first two descriptions suggest columns and tables for it.

## How to check it

1. Go through the checklist at the end of each description.
2. Run `pnpm lint`, `pnpm typecheck` and `pnpm test` in `MCP-server/`, and in `agent/` for question scope.
3. Start everything as in the [README](../README.md) and try it:
   - **Collections:** the warning on the page is gone. Create a collection, add a document to it, and filter the documents by it.
   - **Versions:** upload a file, ask about it, and replace it with a changed file. In a new chat, the same question gets the new answer.
   - **Question scope:** choose one document above the question box, and ask about something that is only in another one. The answer must be "not found".

## Prompts for a coding agent

To use the ready code:

> Read `docs/server-work-for-bar.md` and `docs/server-implementation.md`. Create a new branch from `main` and apply the code with the command in the file. If it does not apply, make the same changes by hand. Don't change the code in `barbot/`. Run lint, type check and tests in `MCP-server/` and `agent/`, then do the steps under "Still to do". Tell me about anything you would do differently.

To write it yourself, one feature at a time:

> Read `docs/server-work-for-bar.md`, `docs/collections-api.md`, and the traps in `docs/server-implementation.md`. Build the server side of collections in `MCP-server/`. Follow the rules and the checklist, and don't change `barbot/`. Run lint, type check and tests at the end.

For the other features, use `docs/document-versions-api.md` or `docs/question-scope-api.md` instead. Question scope also changes `agent/`.
