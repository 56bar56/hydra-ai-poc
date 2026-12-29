#!/bin/sh
# Checks that `docker compose --profile demo up -d` loads the demo documents once, works without internet
# after that, and fails with a clear message when something is wrong. It uses small stand-ins for the
# documents and the models, and a separate project, so it does not touch your library.
#
# With --real it loads the documents of docker/demo/documents.json with the real models instead, and shows
# how long each one took. This can take many minutes.
set -eu
case "${1:-}" in
  "" | --real) mode="${1:-}" ;;
  *) echo "Usage: docker/check-demo.sh [--real]"; exit 1 ;;
esac
cd "$(dirname "$0")/.."

secret() { openssl rand -hex 16; }
export COMPOSE_PROJECT_NAME=knowledge-ai-demo-check
export COMPOSE_PATH_SEPARATOR=:
export COMPOSE_FILE=docker-compose.yml
[ "$mode" = --real ] || COMPOSE_FILE="$COMPOSE_FILE:docker/test/compose.yml:docker/test/demo.yml"
export UI_PORT="${CHECK_UI_PORT:-8980}" LOGIN_PORT="${CHECK_LOGIN_PORT:-8981}" POSTGRES_PORT="${CHECK_POSTGRES_PORT:-5998}"
export POSTGRES_PASSWORD=only-for-this-check COMPOSE_PROFILES=''
# The included login server, also when .env names another one.
export LOGIN_ISSUER='' LOGIN_CLIENT_ID='' LOGIN_KEYS_URL='' LOGIN_PAGE_URL='' LOGIN_TOKEN_URL='' LOGIN_LOGOUT_URL=''
LOGIN_CLIENT_SECRET=$(secret) LOGIN_COOKIE_SECRET=$(secret) DEMO_PASSWORD=$(secret)
export LOGIN_CLIENT_SECRET LOGIN_COOKIE_SECRET DEMO_PASSWORD

# In the project, because Docker on a Mac cannot always read the usual folder for temporary files.
work=$(mktemp -d "$PWD/docker/test/tmp.XXXXXX")
export CHECK_FOLDER="$work/demo"
mkdir "$CHECK_FOLDER"
cp docker/demo/load.mjs "$CHECK_FOLDER"
clean_up() {
  docker compose --profile demo down -v --rmi local > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap clean_up EXIT
trap 'exit 1' INT TERM

fail() {
  echo "FAILED: $1"
  cat "$work/log" 2> /dev/null || true
  exit 1
}

# entry <name> <path> [content] [capitals]: a line of the list, with the checksum of the content.
entry() {
  sum=$(printf %s "${3:-}" | openssl dgst -sha256 -r | cut -d ' ' -f 1)
  if [ "${4:-}" = capitals ]; then sum=$(echo "$sum" | tr a-f A-F); fi # as PowerShell writes it
  printf '{"name":"%s","url":"http://test-files%s","sha256":"%s","sourcePage":"http://test-files"}' "$1" "$2" "$sum"
}

# list <entry>...: what the next run loads.
list() { (IFS=,; echo "[$*]") > "$CHECK_FOLDER/documents.json"; }

loader_log() { docker compose logs --no-color --no-log-prefix demo-documents 2> /dev/null; }

# run <0 or 1>: loads the list, and expects success (0) or a failure (1).
run() {
  result=0
  old=$(loader_log | wc -l) # the container is used again, so its log also has the earlier runs
  docker compose --profile demo up -d > "$work/up" 2>&1 || result=1
  loader_log | tail -n "+$((old + 1))" > "$work/log"
  [ "$result" = "$1" ] || { cat "$work/up"; fail "the command ended with $result and not $1"; }
}

expect() { grep -qF "$1" "$work/log" || fail "the message does not have: $1"; }

expect_no_download() {
  if grep -q '^Downloading' "$work/log"; then fail "it downloaded a file that it already had"; fi
}

expect_library() {
  names=$(docker compose exec -T postgres psql -U library -d docker_library -tAc \
    "SELECT coalesce(string_agg(name || ' ' || status, ', ' ORDER BY name), '') FROM files")
  [ "$names" = "$1" ] || fail "the library has \"$names\" and not \"$1\""
}

expect_no_secrets() {
  docker compose --profile demo logs --no-color > "$work/all" 2>&1
  [ -s "$work/all" ] || fail "there are no logs"
  for value in "$DEMO_PASSWORD" "$LOGIN_CLIENT_SECRET" "$LOGIN_COOKIE_SECRET" 'eyJ[A-Za-z0-9_-]\{10,\}\.' '[?&]code='; do
    if grep -q -- "$value" "$work/all"; then fail "a secret, a token or a login code is in the logs"; fi
  done
  echo "ok      No password or token is in the logs"
}

if [ "$mode" = --real ]; then
  if docker volume inspect knowledge-ai_ollama > /dev/null 2>&1; then
    echo "Copying the models of your project"
    docker compose up --no-start ollama > /dev/null 2>&1
    docker compose run --rm --no-deps --entrypoint cp -v knowledge-ai_ollama:/from:ro ollama -a /from/. /root/.ollama/
  fi
  echo "Loading the documents"
  run 0
  cat "$work/log"
  count=$(grep -c '"sha256"' docker/demo/documents.json)
  library="SELECT id, status FROM files ORDER BY id"
  before=$(docker compose exec -T postgres psql -U library -d docker_library -tAc "$library")
  [ "$(echo "$before" | grep -c '|ready$')" = "$count" ] || fail "not all $count documents are ready"
  echo "ok      The $count documents are ready"
  run 0
  after=$(docker compose exec -T postgres psql -U library -d docker_library -tAc "$library")
  [ "$before" = "$after" ] || fail "running it again changed the library"
  expect_no_download
  echo "ok      Running it again adds and downloads nothing"
  expect_no_secrets
  exit 0
fi

one=$(entry one.md /one.md 'Every employee gets 18 vacation days a year.')
two=$(entry two.md /two.md 'The office opens at 8.' capitals)

docker compose up -d --build login test-files
[ -z "$(docker compose --profile demo ps -aq demo-documents)" ] || fail "a normal start runs the loader"
expect_library ""
echo "ok      A normal start loads nothing"

list "$one"
run 0
expect_library "one.md ready"
echo "ok      The command ends when the document is ready"

list "$one" "$two"
run 0
expect_library "one.md ready, two.md ready"
list "$two"
run 0
expect_no_download
expect_library "one.md ready, two.md ready"
echo "ok      Running it again adds nothing twice, keeps other documents, and downloads nothing"

list "$(entry changed.md /one.md 'Other content')" "$(entry missing.md /missing.md x)" \
  "$(entry broken.pdf /broken.pdf '%PDF-1.7 broken')" "$one"
run 1
expect 'FAILED  "changed.md": the downloaded file is not the one in the list'
expect 'FAILED  "missing.md": it could not be downloaded'
expect 'FAILED  "broken.pdf": its text could not be read'
expect 'ready   "one.md"'
expect '3 of 4 demo documents could not be loaded'
expect_library "broken.pdf failed, one.md ready, two.md ready"
echo "ok      A wrong checksum, a failed download and an unreadable document are reported by name"

expect_no_secrets
