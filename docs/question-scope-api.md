# Question scope: what the agent and the MCP server need to add

For Bar, and for the coding agent that builds this. The UI side is finished. The server side below is not started. [server-work-for-bar.md](server-work-for-bar.md) has an overview of everything the UI needs. Tested code for this is in [server-implementation.md](server-implementation.md).

**Goal (F-12):** a user asks about one collection, or about documents chosen by hand, and the answer uses only those.

**How it works:** the UI finds the documents and sends their IDs with the question. The agent and the MCP server never need to know about collections, so this does not wait for the [collections calls](collections-api.md).

**The main risk is a wrong answer that looks right.** Today the agent ignores fields it does not know, so it would search everything without saying so. That is why the UI hides the feature until the agent says that it supports it.

## 1. Agent: the chat API

The types in [barbot/src/api/types.ts](../barbot/src/api/types.ts) are the source of truth. Two optional fields are new:

```ts
interface ChatRequest {          // POST /api/chat
  messages: ChatTurn[]
  documentIds?: string[]         // answer only from these
}

interface ModelList {            // GET and PUT /api/models
  // ...the existing fields
  canLimitDocuments?: boolean    // send true when documentIds is obeyed
}
```

```http
POST /api/chat
{
  "messages": [{ "role": "user", "content": "כמה ימי חופשה מגיעים לי?" }],
  "documentIds": ["2eb8864d-b99d-4a4a-a8e0-df78acc4756a"]
}
```

The answer has the same events as today.

| `documentIds` | Meaning |
|---|---|
| Missing | All documents, as today |
| A list | Only these. IDs that do not exist are ignored, because a document may have been deleted a moment ago |
| `[]`, or only unknown IDs | Nothing to search. Answer `done` with `found: false`. **Never treat this as "all documents"** |

**Add `canLimitDocuments: true` last.** The UI shows the choice as soon as it sees it.

## 2. MCP server: a filter in the tools

| Tool | New optional input |
|---|---|
| `search_files` | `file_ids: string[]`: search only in these files |
| `list_files` | `file_ids: string[]`: list only these files, and count only them in `total` |

The table above applies to `file_ids` too.

**Filter before ranking.** `Library.search` takes the best `CANDIDATES` from each search and then combines them. If other files are removed after that, a good match in the chosen files may already be gone. So `searchByMeaning` and `searchByWords` in the store need the filter.

`GET /api/search` does not need it for this feature.

## Rules for the agent

1. **The scope covers every search of the question:** the first searches in `#answer`, and each search the model asks for later.
2. **The model cannot change the scope.** The agent sets `file_ids` itself on each call and replaces any value from the model. Remove `file_ids` from the tool description that the model sees, or small models will fill it with invented IDs.
3. **The model does not see the names of other files.** The list of files in the prompt has only those in the scope.
4. **Other tools stay inside the scope too.** If `read_file` is ever added to `allowedTools`, refuse files outside it.
5. **Without `documentIds`, nothing changes.**

The UI already leaves out earlier answers that came from another scope, so the agent can use `messages` as it does now.

## Where it probably goes

Suggestions, from reading the current code:

| File | Change |
|---|---|
| `MCP-server/src/library/store.ts`, `src/stores/memory-store.ts` | An optional list of file IDs in `searchByMeaning`, `searchByWords` and `listFiles`. In `searchByWords`, count the word weights only in the chosen files |
| `MCP-server/src/library/library.ts` | Pass the list through `search` and `listFiles` |
| `MCP-server/src/mcp/tools.ts` | `file_ids` in the input of `search_files` and `list_files` |
| `agent/src/app.ts` | `documentIds` in `chatSchema`, passed to `agent.answer` |
| `agent/src/tools.ts` | The best place for rules 1 to 4: when a scope is set, `call` adds `file_ids` and `list` hides it from the model |
| `agent/src/agent.ts` | Pass the scope to the tools |
| `agent/src/events.ts`, `agent/src/models.ts` | `canLimitDocuments` in `ModelList` and in `list()` |
| `MCP-server/docs/api.md`, `MCP-server/docs/store-guide.md`, `agent/README.md` | The new input, the store rule and the new fields |

For the database later: the filter belongs in the `WHERE` of both searches. With an approximate vector index such as HNSW, a narrow filter can return too few results, so test it with a small scope in a large library.

## Checks

- [ ] In `MCP-server/test/store-contract.ts`: both searches and the list respect the filter, `[]` finds nothing, and unknown IDs are ignored
- [ ] A match in the chosen file is found even when many other files match better
- [ ] In `agent/test/agent.test.ts`: every `search_files` call has the scope, also when the model sends its own `file_ids`
- [ ] The prompt does not have the names of files outside the scope
- [ ] Without `documentIds`, the calls are the same as today
- [ ] An answer that is only in another file gives `found: false`
- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass in both packages

To see it in the UI, run everything as in the [README](../README.md). A button above the question box shows what is searched, once the agent sends `canLimitDocuments`. [barbot/mock/handler.ts](../barbot/mock/handler.ts) has a small working version, used by the UI's tests.

## Not part of this

- **Permissions** (F-19). The scope is the user's own choice, not protection. The server does not check who may see a document.
