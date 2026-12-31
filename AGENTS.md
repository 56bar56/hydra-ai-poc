This repo is public: treat every push, issue and PR as published.

## Where the truth lives

- `PROJECT_GUIDE.md`: decisions, open questions and what each part must do. Read it before planning or scoping work. It wins over every other doc here.
- `docs/original-spec/spec.md`: the original product spec, in Hebrew, with requirements F-01 to F-22 and their phases. Read it when asked what a feature should do or what is left to build. `docs/original-spec/README.md` lists where it is overruled.
- `docs/original-spec/design-slides/source-slides/`: one design slide per screen. Read the matching slide before building or changing UI.
- `CODING_STANDARDS.md`: the rules for reviewing a change. Read it when you review, and give it to every reviewer agent you start.
- `MCP-server/docs/spec.md` and `MCP-server/docs/tickets.md`: the spec and ticket status for the MCP server only.
- `barbot/README.md` and `barbot/src/api/types.ts`: the API contract between the UI, the agent and the MCP server. Change both, and `barbot/mock/`, together with any API change.

## Checks

`MCP-server/`, `agent/` and `barbot/` are separate packages with no root command. CI (`.github/workflows/checks.yml`) runs these on every PR. Before pushing, run them in each package you touched:

- `MCP-server/`, `agent/` (pnpm): `pnpm lint`, `pnpm typecheck`, `pnpm test`. The `MCP-server/` tests need PostgreSQL: `docker compose up -d --wait postgres`
- `barbot/` (npm): `npm run build`, which includes the type check, and `npm test`
- `docker-compose.yml`, `docker/` or a `Dockerfile`: `docker/lint.sh`, `docker/check-restart.sh` and `docker/check-demo.sh`, which need Docker with buildx. `docker/lint.sh` also needs `pnpm install` in `agent/`
- `docker/score/`, or `barbot/src/api/serverEvents.ts`, which it uses: `node --test "docker/score/*.test.mjs"` and `docker/lint.sh`

The checks of a PR do not run again when `main` changes. Before merging, fetch: if `origin/main` has commits that the branch does not, merge them into the branch and wait for the checks again.

Before opening a PR, start a reviewer agent on the diff against `origin/main`, and fix what it finds.

## The running app

All worktrees share one Docker app, the Compose project `knowledge-ai`, and its `.env` is only in the main checkout. `docker compose up` replaces that app with the version of your checkout, so look at `docker ps` and ask the user first. Starting only `postgres` for the tests is fine when it is not running yet.

## Agent skills

### Issue tracker

New issues and specs go to GitHub Issues on `56bar56/hydra-ai-poc`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
