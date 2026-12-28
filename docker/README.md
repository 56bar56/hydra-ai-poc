# Run everything with Docker

One command starts the UI, the agent, the MCP server, PostgreSQL and Ollama with its models. You need only [Docker Desktop](https://www.docker.com/products/docker-desktop/).

## First time

1. In the main folder, copy `.env.example` to `.env`.
2. Set `LIBRARY_API_TOKEN` to any secret of at least 16 letters and digits.
3. If the computer has an NVIDIA graphics card, remove the `#` from the two `COMPOSE_` lines. Without it, answers are much slower.
4. Open Docker Desktop and run:

   ```
   docker compose up -d
   ```

The first run downloads several GB and can take a long time. When the command ends, open **http://localhost:8080**.

## Every day

| Command | What it does |
|---|---|
| `docker compose up -d` | Starts everything |
| `docker compose up -d --build` | Starts everything after a code change |
| `docker compose down` | Stops everything. The models and the library stay |
| `docker compose ps` | Shows what is running |
| `docker compose logs -f agent` | Shows the log of one part: `ui`, `agent`, `mcp-server`, `postgres`, `ollama` or `models` |

**The library stays after a restart.** It has two parts that belong together: the database `docker_library` in the `postgres` volume, and the copies of the original files in the `library-files` volume. Back up, move or delete both together, while the MCP server is stopped. See [MCP-server/README.md](../MCP-server/README.md#where-the-library-is-kept).

## Start only PostgreSQL

For development and tests of the MCP server. It needs no `.env`, and does not start or download the models:

```
docker compose up -d --wait postgres
```

It listens on `127.0.0.1:5433`. [MCP-server/README.md](../MCP-server/README.md#start) explains how to connect. `docker compose stop postgres` stops it and keeps the data.

## Change the model

The easiest way is the button at the top of the UI. You can add models to its list in `agent/agent.config.json`, see [agent/README.md](../agent/README.md#models). There, `localhost` means your computer, so models that run outside Docker work too.

To replace the built-in model:

1. In `.env`, set `CHAT_MODEL` to the name of a model from [ollama.com](https://ollama.com/search?c=tools). It must have the **tools** label:

   ```
   CHAT_MODEL=qwen3:8b
   ```

2. Run `docker compose up -d`. It downloads the model if it is missing.

Uploaded files stay. To see which model is used, run `docker compose logs models`. To go back, remove the line and run the command again.

- **Size:** the model should fit in the memory of the graphics card, with about 2 GB to spare. Otherwise it is much slower.
- **Thinking models**, such as `qwen3:4b`, take much longer to answer. Models with `instruct` in the name usually answer at once.
- **Free space:** old models stay on the disk. Remove one with `docker compose exec ollama ollama rm <name>`.

## How it fits together

```
Browser ──> ui (nginx, port 8080) ──> agent ──> ollama
                     │                  │          ▲
                     └──> mcp-server <──┘          │
                              └────────────────────┘
```

- Only `ui` and `postgres` can be reached from outside Docker, and only from this computer.
- `mcp-server` keeps the library in `postgres`, and the copies of the original files in the `library-files` volume.
- `database` makes the MCP server's database when it is missing, and then stops.
- `ui` adds the token to each request, so it never reaches the browser.
- `models` downloads the models that are missing, and then stops. This is normal.
- After a change in `agent/agent.config.json` or `agent/instructions.md`, run `docker compose restart agent`. After a change in `agent/Modelfile`, run `docker compose up -d --force-recreate models`.
- Development without Docker works as before, and both can run at the same time. Each has its own library: development uses the database `library` and a folder in `MCP-server`.

## Move it to a computer without internet

On the computer with internet, after everything has run once:

```
docker save -o images.tar knowledge-ai-ui knowledge-ai-agent knowledge-ai-mcp-server pgvector/pgvector:1.0.0-pg18-trixie ollama/ollama:0.40.19
docker run --rm -v knowledge-ai_ollama:/models -v "${PWD}:/out" --entrypoint tar ollama/ollama:0.40.19 -cf /out/models.tar -C /models .
```

Copy `images.tar`, `models.tar` and the project folder. The library does not move with these steps, because it is in Docker volumes. Leave out `MCP-server/library-files`, if it exists: it has documents from development. On the other computer, in the project folder:

```
docker load -i images.tar
docker compose up --no-start ollama
docker run --rm -v knowledge-ai_ollama:/models -v "${PWD}:/in" --entrypoint tar ollama/ollama:0.40.19 -xf /in/models.tar -C /models
docker compose up -d
```

## Check that the library stays

`docker/check-restart.sh` adds a document, kills the MCP server, replaces its container and checks that the original is still there. CI runs it on every pull request. It uses its own Compose project, so your library is not touched. Afterwards that project keeps running. To remove it and its data:

```
docker compose -p knowledge-ai-check down -v
```

## Problems

| Problem | What to do |
|---|---|
| `failed to connect to the docker API` | Open Docker Desktop and wait until it has started |
| `port is already allocated` | Set another `UI_PORT` or `POSTGRES_PORT` in `.env` |
| `mcp-server` keeps restarting | Run `docker compose logs mcp-server`. It says what to fix, for example that another server is using the library |
| An error about `nvidia` or `gpu` | Put the `#` back before the two `COMPOSE_` lines in `.env` |
| `service "models" didn't complete successfully` | Run `docker compose logs models`. Usually `LIBRARY_API_TOKEN` is not set in `.env`, the name in `CHAT_MODEL` is wrong, the model has no tools label, or there is no internet for the download |
| Answers are very slow | Run `docker compose exec ollama ollama ps`. It shows whether the graphics card is used |
