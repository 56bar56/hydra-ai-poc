# Run everything with Docker

One command starts the UI, the login, the agent, the MCP server, PostgreSQL and Ollama with its models. You need only [Docker Desktop](https://www.docker.com/products/docker-desktop/).

## First time

1. Open Docker Desktop. In the main folder of the project, run:

   ```
   docker compose run --rm setup
   ```

   It asks if the computer has an NVIDIA graphics card, because answers are much faster with one. Then it makes the file `.env` with new secrets, and shows how to log in. On a Mac with Apple silicon, see [Use the graphics chip of a Mac](#use-the-graphics-chip-of-a-mac) before the next step.

2. Start everything:

   ```
   docker compose up -d
   ```

Every computer makes its own `.env`. Do not share it, and do not put it in Git. You can run the setup again: it adds what is missing, and never changes a value that is there. To do it by hand, copy `.env.example` to `.env` and fill in the empty lines.

The first start downloads several GB and can take a long time. When the command ends, open **http://localhost:8080**. Use `localhost` and not `127.0.0.1`, because the login only knows that name.

## Log in

A login server with two made-up people is included: `dana` and `omer`. Both have the password `DEMO_PASSWORD` from `.env`. The login page is in the language of the browser, Hebrew or English, and has a list to change it.

After changing `DEMO_PASSWORD`, `LOGIN_CLIENT_SECRET`, a port or [realm.json](login-server/realm.json), run `docker compose up -d --force-recreate login-server login`.

The look of the login page is in [login-server/theme](login-server/theme/login/theme.properties), and its texts are in realm.json. A change of the look shows after reloading the page.

### Use the login system of the organisation

It must support OpenID Connect. Register the app there as a confidential web client:

| Setting there | Value |
|---|---|
| Redirect address | `http://localhost:8080/oauth2/callback` |
| Scopes | `openid profile email` |
| Sign the login (ID token) with | RS256, PS256, ES256 or EdDSA |

Then add these to `.env`, with the addresses from the login system's `/.well-known/openid-configuration`:

| In `.env` | Name in that page |
|---|---|
| `LOGIN_ISSUER` | `issuer`, exactly as written there |
| `LOGIN_PAGE_URL` | `authorization_endpoint` |
| `LOGIN_TOKEN_URL` | `token_endpoint` |
| `LOGIN_KEYS_URL` | `jwks_uri` |
| `LOGIN_LOGOUT_URL` | `end_session_endpoint`. Leave it empty if there is none |
| `LOGIN_CLIENT_ID` and `LOGIN_CLIENT_SECRET` | They are given when you register the app |

Everyone who can log in there can use the app. The test login server still runs, but is not used. People then see the login page of that system, and not ours.

This setup is for one computer. To open the app to other computers it needs HTTPS, and then `OAUTH2_PROXY_COOKIE_SECURE` must be `"true"`.

### Check that nothing is open without a login

```
node --env-file=.env docker/test/login.mjs
node --env-file=.env docker/test/keyboard.mjs
```

The first one logs in like a browser and tries to get around the login. The second one uses the login with only the keyboard, in Chrome or Edge without a window. They need Node 24 and the running project. GitHub runs both on every pull request, with small stand-ins for the models.

## Load the demo documents

```
docker compose --profile demo up -d
```

This starts the app and puts the public documents of [demo/documents.json](demo/documents.json) in the library. It downloads them, checks that they are the right files, logs in as `dana` and uploads them. The command ends when all of them are ready, and fails when one is not. To see what happened, run `docker compose logs demo-documents`. The last run is at the end.

- `docker compose up -d` loads no documents.
- Running it again adds nothing twice, and other documents stay as they are. A demo document that was deleted comes back.
- The files are kept in the `demo-files` volume, so only the first time needs internet.
- It works only with the login server that is included.

**To add a document**, add an entry to the list and run the command again:

| Field | Value |
|---|---|
| `name` | The name in the library, with `.pdf`, `.docx`, `.pptx`, `.xlsx` or `.md` at the end |
| `url` | The link that downloads the file |
| `sha256` | The checksum of the file: `shasum -a 256 <file>`, or `Get-FileHash <file>` in PowerShell |
| `licence`, `author` | Who made it, and the licence that allows us to download and use it |
| `sourcePage` | The page where the file and its licence are published |

This repo is public, so never commit the files. To choose a document:

- **Source:** it must not change its files. [Zenodo](https://zenodo.org) does not. Files on data.gov.il are often replaced, and its website refuses downloads by a program.
- **Amount of text:** look at this and not at the file size. Without a graphics card, every 1,800 characters take 3 to 4 seconds on 4 processors ([times](../MCP-server/docs/hebrew-pdf-check.md#how-long-they-take)). An Excel file of 657 KB with 37 sheets would have taken about 50 minutes.
- **Searching with a program:** wait 10 seconds between requests to Zenodo, and send a `User-Agent` that names the program. It refuses the default one of Node.

`docker/check-demo.sh` checks all this in a separate project, with small stand-ins for the documents and the models. It removes that project afterwards. After changing the list, run `docker/check-demo.sh --real`. It loads the real documents with the real embedding model, and shows how long each one took. It copies the models from your project if they are there, so it needs about 4 GB of free space.

## Score the app with test questions

`node --env-file=.env docker/score/ask.mjs` asks the running app questions about the demo documents. See [score/README.md](score/README.md).

## Every day

| Command | What it does |
|---|---|
| `docker compose up -d` | Starts everything |
| `docker compose --profile demo up -d` | Starts everything and [loads the demo documents](#load-the-demo-documents) |
| `docker compose up -d --build` | Starts everything after a code change |
| `docker compose down` | Stops everything. The models and the library stay |
| `docker compose ps` | Shows what is running |
| `docker compose logs -f agent` | Shows the log of one part: `login`, `login-server`, `ui`, `agent`, `mcp-server`, `postgres`, `ollama` or `models` |

**The library stays after a restart.** It has two parts that belong together: the database `docker_library` in the `postgres` volume, and the copies of the original files in the `library-files` volume. Back up, move or delete both together, while the MCP server is stopped. See [MCP-server/README.md](../MCP-server/README.md#where-the-library-is-kept).

## Start only PostgreSQL

For development and tests of the MCP server. It needs no `.env`, and does not start or download the models:

```
docker compose up -d --wait postgres
```

It listens on `127.0.0.1:5433`. [MCP-server/README.md](../MCP-server/README.md#start) explains how to connect. `docker compose stop postgres` stops it and keeps the data.

## Use the graphics chip of a Mac

Docker on a Mac cannot use the graphics chip, so the model reads its text about 7 times slower there. With this setting, the chat model runs in [Ollama](https://ollama.com/download) on the Mac itself. The model for search stays in Docker.

1. Install Ollama on the Mac and open it. Let it open when you log in, because the app needs it after every restart.
2. In `.env`, remove the `#` from this line. No other line that starts with `COMPOSE_FILE` may be active:

   ```
   COMPOSE_FILE=docker-compose.yml:docker-compose.mac.yml
   ```

3. Run `docker compose up -d`. It downloads the chat model into the Ollama on the Mac if it is missing, and makes `knowledge-ai` there, with the same context size as in Docker.

The button at the top of the app then shows `Qwen3 4B (Mac GPU)`, also after a restart. `CHAT_MODEL` works as [below](#change-the-model), but the model is on the Mac.

- Ollama on the Mac removes the model from memory after 5 minutes without questions. The next answer then waits a few seconds longer.
- To go back, put the `#` back and run `docker compose up -d`.
- **Without internet:** install Ollama there too. Then copy the folder `~/.ollama/models` from a Mac where this already works, together with the files of [the steps below](#move-it-to-a-computer-without-internet).

## Change the model

The easiest way is the button at the top of the UI. You can add models to its list in `agent/agent.config.json`, see [agent/README.md](../agent/README.md#models). There, `localhost` means your computer, so models that run outside Docker work too. To use the built-in model outside Docker on a Mac, use [the setting](#use-the-graphics-chip-of-a-mac) and not this list, because the list starts with the built-in model again after each restart.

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
Browser ──> login (port 8080) ──> ui (nginx) ──> agent ──> ollama
   │                                  │            │          ▲
   └──> login-server (port 8081)      └──> mcp-server <──┘    │
                                              └───────────────┘
```

- Only `login`, `login-server` and `postgres` can be reached from outside Docker, and only from this computer.
- `login` lets only people who are logged in through, and adds proof of who they are to each call. It never reaches the page. `mcp-server` and `agent` check it again. See [the decision](../docs/adr/0002-organisation-login.md).
- `mcp-server` keeps the library in `postgres`, and the copies of the original files in the `library-files` volume.
- `database` makes the MCP server's database when it is missing, and then stops.
- `models` downloads the models that are missing, and then stops. This is normal.
- `demo-documents` and `demo` run only with `--profile demo`, and then stop.
- After a change in `agent/agent.config.json` or `agent/instructions.md`, run `docker compose restart agent`. After a change in `agent/Modelfile`, run `docker compose up -d --force-recreate models`. After a change in `docker/nginx.conf.template`, run `docker compose up -d --force-recreate ui`.
- Development without Docker works as before, and both can run at the same time. Each has its own library: development uses the database `library` and a folder in `MCP-server`.

## Move it to a computer without internet

On the computer with internet, after everything has run once:

```
docker save -o images.tar knowledge-ai-ui knowledge-ai-agent knowledge-ai-mcp-server pgvector/pgvector:1.0.0-pg18-trixie ollama/ollama:0.40.19 quay.io/oauth2-proxy/oauth2-proxy:v7.15.6 quay.io/keycloak/keycloak:26.8.4
docker run --rm -v knowledge-ai_ollama:/models -v "${PWD}:/out" --entrypoint tar ollama/ollama:0.40.19 -cf /out/models.tar -C /models .
```

Copy `images.tar`, `models.tar` and the project folder. The library does not move with these steps, because it is in Docker volumes. Leave out `MCP-server/library-files`, if it exists: it has documents from development.

To take the demo documents too, load them once, and then run:

```
docker save -o demo-image.tar node:24-alpine
docker run --rm -v knowledge-ai_demo-files:/files -v "${PWD}:/out" node:24-alpine tar -cf /out/demo-files.tar -C /files .
```

On the other computer, in the project folder:

```
docker load -i images.tar
docker compose up --no-start ollama
docker run --rm -v knowledge-ai_ollama:/models -v "${PWD}:/in" --entrypoint tar ollama/ollama:0.40.19 -xf /in/models.tar -C /models
docker compose up -d
```

For the demo documents, before `docker compose --profile demo up -d`:

```
docker load -i demo-image.tar
docker compose --profile demo up --no-start demo-documents
docker run --rm -v knowledge-ai_demo-files:/files -v "${PWD}:/in" node:24-alpine tar -xf /in/demo-files.tar -C /files
```

## Check that the library stays

`docker/check-restart.sh` adds a document, kills the MCP server, replaces its container and checks that the original is still there. CI runs it on every pull request. It uses its own Compose project, so your library is not touched. It removes that project afterwards.

## Problems

| Problem | What to do |
|---|---|
| `failed to connect to the docker API` | Open Docker Desktop and wait until it has started |
| `port is already allocated` | Set another `UI_PORT`, `LOGIN_PORT` or `POSTGRES_PORT` in `.env` |
| The login page does not open, or comes back again and again | Open the app at `localhost`, not `127.0.0.1`. Then run `docker compose logs login login-server` |
| Every call is refused after the login | `LOGIN_ISSUER` must be exactly the `issuer` of the login system. Run `docker compose logs mcp-server` |
| `mcp-server` keeps restarting | Run `docker compose logs mcp-server`. It says what to fix, for example that another server is using the library |
| An error about `nvidia` or `gpu` | Put the `#` back before the two `COMPOSE_` lines in `.env` |
| An answer fails with "the language model is not available", with [the setting for a Mac](#use-the-graphics-chip-of-a-mac) | Open Ollama on the Mac. If `ollama list` does not show `knowledge-ai`, run `docker compose up -d --force-recreate models` |
| `service "models" didn't complete successfully` | Run `docker compose logs models`. Usually a secret is missing in `.env`, Ollama on the Mac is closed (with [the setting for a Mac](#use-the-graphics-chip-of-a-mac)), the name in `CHAT_MODEL` is wrong, the model has no tools label, or there is no internet for the download |
| `service "demo-documents" didn't complete successfully` | Run `docker compose logs demo-documents`. It names each document that failed, and says what to do |
| An answer fails, and `docker compose logs ollama` has `signal: killed` | Docker has too little memory for the models. Give it at least 8 GB in the settings of Docker Desktop, or set a smaller `CHAT_MODEL`. On Windows with WSL 2, write `memory=8GB` under `[wsl2]` in `%UserProfile%\.wslconfig` instead, and run `wsl --shutdown` |
| Answers are very slow | Run `docker compose exec ollama ollama ps`. It shows whether the graphics card is used. On a Mac, see [Use the graphics chip of a Mac](#use-the-graphics-chip-of-a-mac) |
