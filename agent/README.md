# Agent

The agent loop: it answers questions from the user's files with a local model, or with an online one that the user chooses. It implements `/api/chat`, `/api/models` and `/api/usage` from [barbot/README.md](../barbot/README.md).

```
UI ──> agent ⇄ model (Ollama)
         ⇅
     MCP server (searches the files)
```

For each question, the agent:

1. Searches the files through the MCP server. The model gets the 4 best passages, or fewer when they do not fit in its context. For a follow-up question, it searches twice.
2. Gives the model the question and the text that was found, as numbered sources. The model can search again with other words.
3. Streams the answer to the UI, and adds the source behind each `[1]`. Brackets inside code stay as they are. When the model searches again, only its last step decides whether an answer was found.

When the model says that the sources have no answer, the UI shows "not found".

## Start

You need Node 24, pnpm, [Ollama](https://ollama.com) and the running [MCP server](../MCP-server/README.md#start). Run these commands in this folder.

```sh
ollama pull qwen3:4b-instruct
ollama create knowledge-ai -f Modelfile
pnpm install
```

Copy `.env.example` to `.env` and set `LIBRARY_API_TOKEN` to the same secret as in `MCP-server/.env`. To let people log in instead, use the same `LOGIN_` settings as [the MCP server](../MCP-server/README.md#with-a-login). The agent then calls the MCP server as the person who asked. Then:

```sh
pnpm start
```

The first answer is slower, because Ollama has to load the model.

## Settings

Restart the agent after a change.

| In `agent.config.json` | Meaning |
|---|---|
| `host`, `port` | Where the agent listens. By default, only this computer can reach it |
| `mcpUrl` | The MCP server |
| `model` | The built-in model. It is used after each start, and users can't remove it from the list |
| `localModels`, `onlineModels` | More models to choose from, see [Models](#models) |
| `allowedTools` | The MCP tools the model can use. `search_files` is always used |
| `tokenLimit` | The limit shown in the UI's token meter, or `null`. It does not stop anything |

Docker replaces the addresses with the environment variables `AGENT_HOST`, `AGENT_MCP_URL`, `AGENT_MODEL_URL` and `AGENT_LOCALHOST`.

The rules for the model are in `instructions.md`. It must keep the `NOT_FOUND` rule and the `[1]` rule, because the code depends on them.

## Models

Users change the model with the button at the top of the UI. The change is for everyone who uses this agent, and lasts until the agent restarts. Then the built-in model is used again.

**Local models** need no key. Add each one to `localModels`:

```json
"localModels": [
  { "label": "Llama", "baseUrl": "http://127.0.0.1:1234/v1", "name": "llama-3.1-8b" }
]
```

The address must be on this computer or its network. If it is wrong, only this model fails, with a message in the UI.

**Online models** are in `onlineModels`. The UI asks for the API key, and the agent checks it with the provider before it changes the model. To use a newer model, change its `name`.

| Field | Meaning |
|---|---|
| `label` | The name in the UI. Each model needs a different one |
| `baseUrl` | The address of the API. Local models need an OpenAI-compatible one, such as Ollama, LM Studio or vLLM. It usually ends with `/v1` |
| `name` | The name of the model on that server |
| `options` | Extra fields for each model call. `max_tokens` includes the model's thinking. An answer that reaches it fails with an error |
| `tools` | Set it to `false` if the model can't use tools. It then answers from the first search only |
| `contextTokens` | How much the model can read and write for one question, by default 8192, and never less. The agent gives it fewer passages to fit in this. A higher number needs a model with that context |
| `api` | Only for online models: `claude`, or `openai` for every OpenAI-compatible API |

- **Online models get the user's questions and parts of their files.** The UI says so before it connects. For a closed network, set `onlineModels` to `[]`.
- **The API key stays in the agent's memory.** It is never saved, logged or sent back to the browser, and it is deleted when the model changes or the agent restarts.
- **Local models need a context of about 8,000 tokens.** Ollama's default can be smaller, and then it cuts the text without an error. Set `num_ctx` in a Modelfile, like in [Modelfile](Modelfile).
- ChatGPT has `"tools": false` because OpenAI's newest models can't use tools through this API.
- Claude's `fallbacks` option lets another Claude model answer when the first one refuses. Remove it together with `betas` if you don't want that.

**To replace the built-in model** with Docker, set `CHAT_MODEL` in `.env`, see [docker/README.md](../docker/README.md#change-the-model). On a Mac, it can [use the graphics chip](../docker/README.md#use-the-graphics-chip-of-a-mac). Without Docker, change the `FROM` line in `Modelfile` and run `ollama create` again.

## Good to know

- **The model can't change or delete files.** Only the tools in `allowedTools` work, even if a document tells the model to use another one.
- **A question can be limited to some documents** with `documentIds`. The agent adds them to every search itself, and the model can't see or change them. An empty list means no documents, never all of them.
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
