import type { Client, QueryConfig } from 'pg';

/**
 * Numbered schema updates: the first entry makes version 1, the second version 2, and so on.
 * Only add to the end. Changing an entry does not change databases that already ran it.
 */
export const SCHEMA_UPDATES: readonly string[] = [
  `
  CREATE EXTENSION IF NOT EXISTS vector;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;

  CREATE TABLE files (
    id text PRIMARY KEY,
    -- The order in which files were added.
    added bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    name text NOT NULL,
    type text NOT NULL,
    origin text NOT NULL,
    source_path text,
    size_bytes bigint NOT NULL,
    sha256 text NOT NULL,
    status text NOT NULL,
    progress json,
    error json,
    warnings json NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    embedding_model text
  );
  -- Not unique: two files may have the same content.
  CREATE INDEX files_sha256 ON files (sha256);
  -- A hash index, because a path can be too long for the usual kind.
  CREATE INDEX files_source_path ON files USING hash (source_path);

  -- Locations are json and not jsonb, because jsonb refuses some characters that files contain.
  CREATE TABLE sections (
    file_id text NOT NULL REFERENCES files ON DELETE CASCADE,
    position integer NOT NULL,
    text text NOT NULL,
    location json NOT NULL,
    PRIMARY KEY (file_id, position)
  );

  CREATE TABLE chunks (
    id text PRIMARY KEY,
    file_id text NOT NULL REFERENCES files ON DELETE CASCADE,
    position integer NOT NULL,
    text text NOT NULL,
    search_text text NOT NULL,
    -- The words of search_text, for ranking exact words first.
    words text[] NOT NULL,
    location json NOT NULL,
    embedding vector(1024) NOT NULL,
    UNIQUE (file_id, position)
  );
  CREATE INDEX chunks_search_text ON chunks USING gin (search_text gin_trgm_ops);
  `,
  `
  ALTER TABLE files
    ADD COLUMN version integer NOT NULL DEFAULT 1,
    ADD COLUMN version_created_at timestamptz,
    ADD COLUMN replacement json;
  UPDATE files SET version_created_at = created_at;
  ALTER TABLE files ALTER COLUMN version_created_at SET NOT NULL;

  CREATE TABLE collections (
    id text PRIMARY KEY,
    added bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    name text NOT NULL,
    description text NOT NULL,
    created_at timestamptz NOT NULL
  );
  CREATE TABLE collection_files (
    collection_id text NOT NULL REFERENCES collections ON DELETE CASCADE,
    file_id text NOT NULL REFERENCES files ON DELETE CASCADE,
    added bigint GENERATED ALWAYS AS IDENTITY,
    PRIMARY KEY (collection_id, file_id)
  );
  CREATE INDEX collection_files_file_id ON collection_files (file_id);
  `,
];

/** Long, because an update may have to change every row of a large library. */
const UPDATE_TIMEOUT_MS = 30 * 60_000;

/** Runs the updates this database does not have yet. A failed update changes nothing. */
export async function updateSchema(client: Client, updates: readonly string[]): Promise<void> {
  await client.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)');
  const { rows } = await client.query<{ version: number }>('SELECT version FROM schema_version');
  const current = rows[0]?.version ?? 0;
  if (current > updates.length) {
    throw new Error(
      `The library database has schema version ${current}, but this server only knows version ${updates.length}. Update the server.`,
    );
  }
  for (let version = current + 1; version <= updates.length; version++) {
    // PostgreSQL runs statements sent together as one transaction.
    const update: QueryConfig & { query_timeout: number } = {
      text: `
        ${updates[version - 1]};
        DELETE FROM schema_version;
        INSERT INTO schema_version VALUES (${version});
      `,
      query_timeout: UPDATE_TIMEOUT_MS,
    };
    await client.query(update);
  }
}
