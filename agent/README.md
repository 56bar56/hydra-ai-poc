# Agent

The agent loop: it answers questions from the user's files with a local model. It implements `/api/chat` and `/api/usage` from [barbot/README.md](../barbot/README.md).

```
UI ──> agent ⇄ model (Ollama)
         ⇅
     MCP server (searches the files)
```

For each question, the agent:

1. Searches the files through the MCP server.
2. Gives the model the question and the text that was found, as numbered sources. The model can search again with other words.
3. Streams the answer to the UI, and adds the source behind each `[1]`.

When the model says that the sources have no answer, the UI shows "not found".

## Start

You need Node 24, pnpm, [Ollama](https://ollama.com) and the running [MCP server](../MCP-server/README.md#start). Run these commands in this folder.

```sh
ollama pull qwen3:4b-instruct
ollama create knowledge-ai -f Modelfile
pnpm install
```

Copy `.env.example` to `.env` and set `LIBRARY_API_TOKEN` to the same secret as in `MCP-server/.env`. Then:

```sh
pnpm start
```

The first answer is slower, because Ollama has to load the model.

## Settings

Restart the agent after a change.

| In `agent.config.json` | Meaning |
|---|---|
| `port` | Where the agent listens, on this computer only |
| `mcpUrl` | The MCP server |
| `model.baseUrl` | Any server with an OpenAI-compatible chat completions API |
| `model.name` | The model. It must support tools |
| `model.options` | Extra fields for each model call. `max_tokens` includes the model's thinking. An answer that reaches it fails with an error |
| `allowedTools` | The MCP tools the model can use. `search_files` is always used |
| `tokenLimit` | The limit shown in the UI's token meter, or `null`. It does not stop anything |

The rules for the model are in `instructions.md`. It must keep the `NOT_FOUND` rule and the `[1]` rule, because the code depends on them.

**To try another Ollama model,** change the `FROM` line in `Modelfile` and run `ollama create` again.

## Good to know

- **The model can't change or delete files.** Only the tools in `allowedTools` work, even if a document tells the model to use another one.
- **Quotes are found by the agent, not written by the model.** It picks the sentence in the source that shares the most words with the claim. If none do, for example when the languages differ, the whole passage is marked.
- **`read_file` is not allowed by default.** One page of it can fill the model's context, and its text cannot be cited by page.
- Token usage starts from zero when the agent restarts.

## Develop

| Command | What it does |
|---|---|
| `pnpm test` | Runs the tests. They need no model and no MCP server |
| `pnpm lint` | Checks code and formatting |
| `pnpm typecheck` | Checks types |
| `pnpm format` | Fixes formatting |
