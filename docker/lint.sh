#!/bin/sh
# Checks the scripts in this folder. ESLint comes from the agent, so run `pnpm install` in agent/ first.
set -eu
cd "$(dirname "$0")/.."
docker run --rm -v "$PWD/docker:/mnt:ro" koalaman/shellcheck:v0.11.0 check-demo.sh check-restart.sh lint.sh
agent/node_modules/.bin/eslint --config docker/eslint.config.mjs --max-warnings 0 docker
for extra in gpu mac; do docker compose -f docker-compose.yml -f "docker-compose.$extra.yml" config -q; done
echo "OK: the scripts have no problems"
