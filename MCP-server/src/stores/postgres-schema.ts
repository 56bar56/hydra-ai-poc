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
  // Makes word search fast, see docs/search-benchmark.md.
  `
  -- Every different word in the library. The second time a word is in the same chunk it counts as another
  -- word, with its own key, and so on. So the number of keys a chunk has for a word is how often it is there.
  CREATE TABLE words (
    -- A hash of the word and which time it is, because a word can be too long for an index.
    key uuid PRIMARY KEY,
    word text NOT NULL,
    -- The number of chunks with this key. A word that is in no chunk is deleted.
    chunk_count integer NOT NULL
  ) WITH (fillfactor = 70);

  -- Search reads only the index and the first two columns, so the keys are kept out of the rows.
  CREATE TABLE chunk_words (
    file bigint NOT NULL REFERENCES files (added) ON DELETE CASCADE,
    position integer NOT NULL,
    keys uuid[] NOT NULL,
    PRIMARY KEY (file, position)
  ) WITH (toast_tuple_target = 128);
  ALTER TABLE chunk_words ALTER COLUMN keys SET STORAGE EXTERNAL;

  INSERT INTO chunk_words
    SELECT f.added, c.position, ARRAY(
      SELECT md5(row_number() OVER (PARTITION BY word) || ' ' || word)::uuid FROM unnest(c.words) word
    )
    FROM chunks c JOIN files f ON f.id = c.file_id;
  INSERT INTO words
    SELECT md5(nth || ' ' || word)::uuid, word, count(*)
    FROM chunks c CROSS JOIN LATERAL (
      SELECT word, row_number() OVER (PARTITION BY word) AS nth FROM unnest(c.words) word
    ) counted
    GROUP BY word, nth;

  -- Without fastupdate, because searches would have to read its list of waiting changes.
  CREATE INDEX chunk_words_keys ON chunk_words USING gin (keys) WITH (fastupdate = off);
  CREATE INDEX words_word ON words USING gin (word gin_trgm_ops) WITH (fastupdate = off);

  -- PostgreSQL does not know that reading the keys themselves is slow. In a small library it would do that
  -- instead of using the index.
  CREATE OR REPLACE FUNCTION chunks_with(wanted uuid) RETURNS TABLE (file bigint, "position" integer)
    LANGUAGE sql STABLE PARALLEL SAFE ROWS 250 SET enable_seqscan = off
    AS 'SELECT c.file, c.position FROM chunk_words c WHERE c.keys @> ARRAY[wanted]';

  DROP INDEX chunks_search_text;
  ALTER TABLE chunks DROP COLUMN words;
  ANALYZE words, chunk_words;
  `,
  // Lets indexing continue after a restart.
  `
  -- The vectors of a document that is still being indexed. They move to chunks when it is complete.
  CREATE TABLE saved_progress (
    file_id text NOT NULL REFERENCES files ON DELETE CASCADE,
    position integer NOT NULL,
    -- Stands for the exact texts and model. Vectors with another key must not be used.
    key text NOT NULL,
    embedding vector(1024) NOT NULL,
    PRIMARY KEY (file_id, position)
  );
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
