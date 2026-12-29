#!/bin/sh
# Checks that a document and its original survive when the MCP server is killed and its container is
# replaced. Uses docker-compose.yml with one change, see docker/test/restart.yml. It is a separate project,
# so it does not touch your library, and it is removed at the end.
# Needs no models: without them the document is not indexed, but it is still saved.
set -eu
cd "$(dirname "$0")/.."

export COMPOSE_PROJECT_NAME=knowledge-ai-check
export COMPOSE_PATH_SEPARATOR=:
export COMPOSE_FILE=docker-compose.yml:docker/test/restart.yml
export POSTGRES_PORT="${CHECK_POSTGRES_PORT:-5999}"
export POSTGRES_PASSWORD=only-for-this-check

clean_up() { docker compose down -v --rmi local > /dev/null 2>&1 || true; }
trap clean_up EXIT
trap 'exit 1' INT TERM

start_server() {
  docker compose up -d --no-deps --force-recreate --wait --wait-timeout 60 mcp-server && return
  docker compose logs --tail 30 mcp-server
  echo "FAILED: the MCP server did not start"
  exit 1
}

# Runs JavaScript inside the server's container, because its port is not published.
in_server() {
  docker compose exec -T mcp-server node --input-type=module -e "
    const call = async (path, init) => {
      const headers = { authorization: 'Bearer ' + process.env.LIBRARY_API_TOKEN };
      const response = await fetch('http://127.0.0.1:3717' + path, { ...init, headers });
      if (!response.ok) throw new Error(path + ' returned ' + response.status + ': ' + (await response.text()));
      return response;
    };
    $1"
}

docker compose build mcp-server
docker compose up -d --wait postgres
docker compose run --rm --no-deps database
start_server

text="saved at $(date)"
id=$(in_server "
  const body = new FormData();
  body.append('file', new Blob(['$text']), 'check.md');
  const { file } = await (await call('/api/files', { method: 'POST', body })).json();
  console.log(file.id);")

docker compose kill mcp-server
start_server

found=$(in_server "console.log(await (await call('/api/documents/$id/content')).text());")
if [ "$found" != "$text" ]; then
  echo "FAILED: the original is \"$found\" and not \"$text\""
  exit 1
fi
echo "OK: the document and its original are still there"
