import { Pool, type Client, type QueryResult, type QueryResultRow } from 'pg';
import { splitWords } from '../library/clean-text.ts';
import { LibraryError } from '../library/errors.ts';
import type { LibraryStore } from '../library/store.ts';
import type {
  Chunk,
  ChunkHit,
  CollectionRecord,
  FileContent,
  FileRecord,
  Location,
  Section,
  Warning,
} from '../library/types.ts';
import {
  CONNECT_TIMEOUT_MS,
  isConnectionProblem,
  LibraryHold,
  modelNames,
  throwClearly,
  type HoldOptions,
} from './postgres-hold.ts';
import { SCHEMA_UPDATES } from './postgres-schema.ts';

const INSERT_BATCH = 100;
// A partial match must always score lower than an exact one, which scores at least 0.5.
const PARTIAL_WEIGHT = 0.4;

const FILE_COLUMNS = {
  id: 'id',
  name: 'name',
  type: 'type',
  origin: 'origin',
  sourcePath: 'source_path',
  sizeBytes: 'size_bytes',
  sha256: 'sha256',
  status: 'status',
  progress: 'progress',
  error: 'error',
  warnings: 'warnings',
  version: 'version',
  versionCreatedAt: 'version_created_at',
  replacement: 'replacement',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
} satisfies Record<keyof FileRecord, string>;
const JSON_FIELDS = new Set<string>(['progress', 'error', 'warnings', 'replacement']);

type FileRow = Omit<
  FileRecord,
  'sourcePath' | 'sizeBytes' | 'versionCreatedAt' | 'createdAt' | 'updatedAt'
> & {
  source_path: string | null;
  size_bytes: string;
  version_created_at: Date;
  created_at: Date;
  updated_at: Date;
};

interface CollectionRow {
  id: string;
  name: string;
  description: string;
  file_ids: string[];
  created_at: Date;
}

interface HitRow {
  id: string;
  file_id: string;
  position: number;
  text: string;
  search_text: string;
  location: Location;
  file_name: string;
}
const HIT_COLUMNS = 'c.id, c.file_id, c.position, c.text, c.search_text, c.location, f.name AS file_name';

/** Keeps the library in PostgreSQL, with pgvector for meaning and pg_trgm to find words by a part of them. */
export class PostgresStore implements LibraryStore {
  /** For reading. Changes go through the hold. */
  readonly #pool: Pool;
  readonly #hold: LibraryHold;

  readonly #modelNames: string[];

  private constructor(pool: Pool, hold: LibraryHold, embeddingModel: string) {
    this.#pool = pool;
    this.#hold = hold;
    this.#modelNames = modelNames(embeddingModel);
  }

  /** Takes the library for this process, and updates an older schema. */
  static async open({
    updates = SCHEMA_UPDATES,
    ...options
  }: Omit<HoldOptions, 'updates'> & { updates?: readonly string[] }): Promise<PostgresStore> {
    const { databaseUrl } = options;
    const hold = await LibraryHold.take({ ...options, updates });
    const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: CONNECT_TIMEOUT_MS });
    // An unused connection that breaks is replaced by the next query, which reports any lasting problem.
    pool.on('error', () => undefined);
    return new PostgresStore(pool, hold, options.embeddingModel);
  }

  async whenWritable(): Promise<void> {
    await this.#hold.whenHeld();
  }

  async createFile(file: FileRecord): Promise<void> {
    const { columns, values } = toColumns(file);
    const places = columns.map((_, i) => `$${i + 1}`);
    await this.#hold.write((client) =>
      client.query(`INSERT INTO files (${columns.join(', ')}) VALUES (${places.join(', ')})`, values),
    );
  }

  async updateFile(id: string, changes: Partial<Omit<FileRecord, 'id'>>): Promise<void> {
    if (Object.keys(changes).length === 0) return;
    if (changes.sha256 === undefined) {
      await this.#hold.write((client) => updateRow(client, id, changes));
      return;
    }
    await this.#transaction(async (client) => {
      await client.query(
        'DELETE FROM saved_progress p USING files f WHERE p.file_id = $1 AND f.id = $1 AND f.sha256 <> $2',
        [id, changes.sha256],
      );
      await updateRow(client, id, changes);
    });
  }

  async getFile(id: string): Promise<FileRecord | null> {
    return this.#findFile('id = $1', id);
  }

  async findBySourcePath(path: string): Promise<FileRecord | null> {
    return this.#findFile('source_path = $1', path);
  }

  async findByHash(sha256: string): Promise<FileRecord | null> {
    return this.#findFile(`sha256 = $1 AND origin <> 'saved_text'`, sha256);
  }

  async findSavedTextByName(name: string): Promise<FileRecord | null> {
    return this.#findFile(`lower(name) = lower($1) AND origin = 'saved_text'`, name);
  }

  async listFiles(
    offset: number,
    limit: number,
    fileIds?: string[],
  ): Promise<{ files: FileRecord[]; total: number }> {
    const ids = toIdList(fileIds);
    const [page, count] = await Promise.all([
      this.#read<FileRow>(
        `SELECT * FROM files f WHERE ${isIn('$3')} ORDER BY added DESC OFFSET $1 LIMIT $2`,
        [offset, limit, ids],
      ),
      this.#read<{ total: number }>(`SELECT count(*)::integer AS total FROM files f WHERE ${isIn('$1')}`, [
        ids,
      ]),
    ]);
    return { files: page.rows.map(toRecord), total: count.rows[0]!.total };
  }

  async commitContent(file: FileRecord, content: FileContent): Promise<void> {
    await this.#transaction(async (client) => {
      // This also locks the row, so the file cannot be deleted halfway through.
      if (!(await updateRow(client, file.id, file))) {
        throw new LibraryError('FILE_NOT_FOUND', `The file "${file.name}" was deleted.`);
      }
      await client.query('UPDATE files SET embedding_model = $2 WHERE id = $1', [
        file.id,
        content.embeddingModel,
      ]);
      await client.query('DELETE FROM sections WHERE file_id = $1', [file.id]);
      await deleteChunks(client, file.id);
      await insertSections(client, file.id, content.sections);
      await insertChunks(client, file.id, content.chunks);
      await client.query('DELETE FROM saved_progress WHERE file_id = $1', [file.id]);
    });
  }

  async saveProgress(fileId: string, key: string, start: number, embeddings: number[][]): Promise<void> {
    await this.#transaction(async (client) => {
      await client.query('DELETE FROM saved_progress WHERE file_id = $1 AND key <> $2', [fileId, key]);
      await client.query(
        `INSERT INTO saved_progress (file_id, position, key, embedding)
         SELECT f.id, saved.position, $2, saved.embedding
         FROM files f, unnest($3::integer[], $4::vector[]) AS saved (position, embedding)
         WHERE f.id = $1
         ON CONFLICT (file_id, position) DO UPDATE SET embedding = excluded.embedding`,
        [fileId, key, embeddings.map((_, i) => start + i), embeddings.map(toVector)],
      );
    });
  }

  async getProgress(fileId: string, key: string): Promise<number[][]> {
    const { rows } = await this.#read<{ position: number; embedding: string }>(
      'SELECT position, embedding::text FROM saved_progress WHERE file_id = $1 AND key = $2 ORDER BY position',
      [fileId, key],
    );
    const missing = rows.findIndex(({ position }, i) => position !== i);
    const usable = missing === -1 ? rows : rows.slice(0, missing);
    return usable.map(({ embedding }) => JSON.parse(embedding) as number[]);
  }

  async getSections(fileId: string): Promise<Section[]> {
    const { rows } = await this.#read<Section>(
      'SELECT text, location FROM sections WHERE file_id = $1 ORDER BY position',
      [fileId],
    );
    return rows;
  }

  async deleteFile(id: string): Promise<boolean> {
    return this.#transaction(async (client) => {
      await deleteChunks(client, id);
      // The sections and places in collections go with it, see ON DELETE CASCADE in the schema.
      const { rowCount } = await client.query('DELETE FROM files WHERE id = $1', [id]);
      return rowCount === 1;
    });
  }

  async listCollections(): Promise<CollectionRecord[]> {
    const { rows } = await this.#read<CollectionRow>(
      `SELECT id, name, description, created_at, ARRAY(
         SELECT file_id FROM collection_files WHERE collection_id = c.id ORDER BY added
       ) AS file_ids
       FROM collections c ORDER BY added`,
    );
    return rows.map(({ id, name, description, file_ids, created_at }) => ({
      id,
      name,
      description,
      fileIds: file_ids,
      createdAt: created_at.toISOString(),
    }));
  }

  async createCollection({ id, name, description, createdAt }: CollectionRecord): Promise<void> {
    await this.#hold.write((client) =>
      client.query('INSERT INTO collections (id, name, description, created_at) VALUES ($1, $2, $3, $4)', [
        id,
        storableText(name),
        storableText(description),
        createdAt,
      ]),
    );
  }

  async updateCollection(
    id: string,
    { name, description }: Partial<Pick<CollectionRecord, 'name' | 'description'>>,
  ): Promise<void> {
    await this.#hold.write((client) =>
      client.query(
        `UPDATE collections SET name = coalesce($2, name), description = coalesce($3, description)
         WHERE id = $1`,
        [id, name && storableText(name), description && storableText(description)],
      ),
    );
  }

  async deleteCollection(id: string): Promise<boolean> {
    const { rowCount } = await this.#hold.write((client) =>
      client.query('DELETE FROM collections WHERE id = $1', [id]),
    );
    return rowCount === 1;
  }

  async setFileCollections(fileId: string, collectionIds: string[]): Promise<void> {
    await this.#transaction(async (client) => {
      await client.query('DELETE FROM collection_files WHERE file_id = $1', [fileId]);
      await client.query(
        `INSERT INTO collection_files (collection_id, file_id)
         SELECT c.id, f.id FROM collections c, files f WHERE c.id = ANY($2::text[]) AND f.id = $1`,
        [fileId, collectionIds],
      );
    });
  }

  async searchByMeaning(embedding: number[], limit: number, fileIds?: string[]): Promise<ChunkHit[]> {
    // While this server had lost the library, another one may have filled it with another model's vectors.
    // There is no vector index on purpose, so this compares every vector and misses nothing.
    const { rows } = await this.#read<HitRow>(
      `SELECT ${HIT_COLUMNS}
       FROM chunks c JOIN files f ON f.id = c.file_id
       WHERE f.status = 'ready' AND ${isIn('$3')}
         AND (f.embedding_model IS NULL OR f.embedding_model = ANY($4::text[]))
       ORDER BY c.embedding <=> $1::vector, f.added, c.position
       LIMIT $2`,
      [toVector(embedding), limit, toIdList(fileIds), this.#modelNames],
    );
    return rows.map(toHit);
  }

  async searchByWords(terms: string[], limit: number, fileIds?: string[]): Promise<ChunkHit[]> {
    if (terms.length === 0) return [];
    // One part per term, so PostgreSQL can decide for each whether the index on the words helps.
    const matches = terms.map((term, i) => {
      const [value, pattern] = [`$${i * 2 + 3}::text`, `$${i * 2 + 4}::text`];
      // Text that contains a whole word always has it inside one of its own words. So the list of words is
      // enough, and no text has to be read. See chunk_words in the schema.
      return isWord(term)
        ? `SELECT ${i} AS term, c.file, c.position,
             count(*) FILTER (WHERE w.word = ${value}) AS exact, count(*) AS partial
           FROM words w, chunks_with(w.key) c
           WHERE w.word LIKE ${pattern} AND c.file IN (SELECT added FROM searched)
           GROUP BY c.file, c.position`
        : `SELECT ${i}, s.added, c.position, 0, (
             SELECT count(*) FROM chunk_words cw JOIN words w ON w.key = ANY(cw.keys)
             WHERE cw.file = s.added AND cw.position = c.position AND strpos(w.word, ${value}) > 0
           )
           FROM chunks c JOIN searched s ON s.id = c.file_id
           WHERE c.search_text LIKE ${pattern}`;
    });
    // Rare terms count for more. More matches score higher, but with smaller and smaller steps.
    const { rows } = await this.#read<HitRow>(
      `WITH searched AS MATERIALIZED (
         SELECT id, added FROM files f WHERE f.status = 'ready' AND ${isIn('$2')}
       ),
       matches (term, file, position, exact, partial) AS MATERIALIZED (${matches.join(' UNION ALL ')}),
       total AS (
         SELECT count(*) AS chunks FROM chunk_words WHERE file IN (SELECT added FROM searched)
       ),
       weights AS (
         SELECT term, ln(1 + (SELECT chunks FROM total) / (count(*) + 0.5)::float8) AS weight
         FROM matches GROUP BY term
       ),
       best AS (
         -- Always adds up in the same order, because rounding could otherwise change the order of equal scores.
         SELECT file, position, sum(weight * CASE
             WHEN exact > 0 THEN exact / (exact + 1)::float8
             ELSE ${PARTIAL_WEIGHT} * greatest(partial, 1) / (greatest(partial, 1) + 1)::float8
           END ORDER BY term) AS score
         FROM matches JOIN weights USING (term)
         GROUP BY file, position
         ORDER BY score DESC, file, position
         LIMIT $1
       )
       SELECT ${HIT_COLUMNS}
       FROM best JOIN files f ON f.added = best.file
         JOIN chunks c ON c.file_id = f.id AND c.position = best.position
       ORDER BY best.score DESC, best.file, best.position`,
      [limit, toIdList(fileIds), ...terms.flatMap((term) => [term, `%${escapeLike(term)}%`])],
    );
    return rows.map(toHit);
  }

  async close(): Promise<void> {
    await this.#pool.end();
    await this.#hold.release();
  }

  /** The oldest match. */
  async #findFile(condition: string, value: string): Promise<FileRecord | null> {
    if (value.includes('\0')) return null; // PostgreSQL refuses this character, so nothing stored has it
    const { rows } = await this.#read<FileRow>(
      `SELECT * FROM files WHERE ${condition} ORDER BY added LIMIT 1`,
      [value],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async #read<Row extends QueryResultRow>(sql: string, values: unknown[] = []): Promise<QueryResult<Row>> {
    return this.#pool.query<Row>(sql, values).catch(throwClearly);
  }

  async #transaction<T>(action: (client: Client) => Promise<T>): Promise<T> {
    return this.#hold.write(async (client) => {
      try {
        await client.query('BEGIN');
        const result = await action(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        // PostgreSQL itself undoes the changes of a lost connection.
        if (!isConnectionProblem(error)) await client.query('ROLLBACK');
        throw error;
      }
    });
  }
}

function toColumns(fields: Partial<FileRecord>): { columns: string[]; values: unknown[] } {
  const entries = Object.entries(fields);
  return {
    columns: entries.map(([field]) => FILE_COLUMNS[field as keyof FileRecord]),
    values: entries.map(([field, value]) =>
      JSON_FIELDS.has(field) && value !== null ? JSON.stringify(value) : value,
    ),
  };
}

/** Returns false if there is no such file. */
async function updateRow(client: Client, id: string, changes: Partial<FileRecord>): Promise<boolean> {
  const { columns, values } = toColumns(changes);
  const assignments = columns.map((column, i) => `${column} = $${i + 2}`);
  const { rowCount } = await client.query(`UPDATE files SET ${assignments.join(', ')} WHERE id = $1`, [
    id,
    ...values,
  ]);
  return rowCount === 1;
}

async function insertSections(client: Client, fileId: string, sections: Section[]): Promise<void> {
  for (let start = 0; start < sections.length; start += INSERT_BATCH) {
    const batch = sections.slice(start, start + INSERT_BATCH);
    await client.query(
      `INSERT INTO sections (file_id, position, text, location)
       SELECT $1, * FROM unnest($2::integer[], $3::text[], $4::json[])`,
      [
        fileId,
        batch.map((_, i) => start + i),
        batch.map(({ text }) => storableText(text)),
        batch.map(({ location }) => JSON.stringify(location)),
      ],
    );
  }
}

async function insertChunks(client: Client, fileId: string, chunks: Chunk[]): Promise<void> {
  for (let start = 0; start < chunks.length; start += INSERT_BATCH) {
    const batch = chunks.slice(start, start + INSERT_BATCH);
    await client.query(
      `INSERT INTO chunks (file_id, id, position, text, search_text, location, embedding)
       SELECT $1, * FROM unnest($2::text[], $3::integer[], $4::text[], $5::text[], $6::json[], $7::vector[])`,
      [
        fileId,
        batch.map(({ id }) => id),
        batch.map(({ position }) => position),
        batch.map(({ text }) => storableText(text)),
        batch.map(({ searchText }) => storableText(searchText)),
        batch.map(({ location }) => JSON.stringify(location)),
        batch.map(({ embedding }) => toVector(embedding)),
      ],
    );
    await insertWords(client, fileId, batch);
  }
}

/** Writes which words are in the chunks, for word search. The schema explains the keys. */
async function insertWords(client: Client, fileId: string, chunks: Chunk[]): Promise<void> {
  await client.query(
    `WITH chunk AS (SELECT * FROM unnest($2::integer[], $3::text[]) AS chunk (position, words)),
     keyed AS MATERIALIZED (
       SELECT position, word, md5(nth || ' ' || word)::uuid AS key
       FROM (
         SELECT position, word, row_number() OVER (PARTITION BY position, word) AS nth
         FROM chunk, unnest(string_to_array(words, ' ')) word
       ) counted
     ),
     added_words AS (
       INSERT INTO words (key, word, chunk_count) SELECT key, word, count(*) FROM keyed GROUP BY key, word
       ON CONFLICT (key) DO UPDATE SET chunk_count = words.chunk_count + excluded.chunk_count
     )
     INSERT INTO chunk_words (file, position, keys)
     SELECT (SELECT added FROM files WHERE id = $1), position,
       coalesce(array_agg(key) FILTER (WHERE key IS NOT NULL), '{}')
     FROM chunk LEFT JOIN keyed USING (position) GROUP BY position`,
    [
      fileId,
      chunks.map(({ position }) => position),
      chunks.map(({ searchText }) => splitWords(searchText).join(' ')), // a word never contains a space
    ],
  );
}

/** Also deletes the words that are then in no other chunk. */
async function deleteChunks(client: Client, fileId: string): Promise<void> {
  await client.query(
    `WITH deleted AS (
       DELETE FROM chunk_words WHERE file = (SELECT added FROM files WHERE id = $1) RETURNING keys
     ),
     lost AS (SELECT key, count(*) AS chunk_count FROM deleted, unnest(keys) key GROUP BY key)
     MERGE INTO words w USING lost ON w.key = lost.key
     WHEN MATCHED AND w.chunk_count <= lost.chunk_count THEN DELETE
     WHEN MATCHED THEN UPDATE SET chunk_count = w.chunk_count - lost.chunk_count`,
    [fileId],
  );
  await client.query('DELETE FROM chunks WHERE file_id = $1', [fileId]);
}

function isWord(term: string): boolean {
  return splitWords(term)[0] === term;
}

/** Without a list, every file is in it. With an empty list, no file is. */
function isIn(ids: string): string {
  return `(${ids}::text[] IS NULL OR f.id = ANY(${ids}::text[]))`;
}

/** Leaves out IDs that PostgreSQL would refuse. No file has them. */
function toIdList(fileIds?: string[]): string[] | null {
  return fileIds?.filter((id) => !id.includes('\0')) ?? null;
}

/** PostgreSQL cannot store the character U+0000, which damaged files may contain. */
function storableText(text: string): string {
  return text.replaceAll('\0', '\uFFFD');
}

function toVector(values: number[]): string {
  return `[${values.join(',')}]`;
}

/** Makes `%`, `_` and `\` in a LIKE pattern stand for themselves. */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

function toRecord(row: FileRow): FileRecord {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    origin: row.origin,
    sourcePath: row.source_path,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    status: row.status,
    progress: row.progress,
    error: row.error,
    // Before #60 a warning was only its message.
    warnings: row.warnings.map((warning: Warning | string) =>
      typeof warning === 'string' ? { code: 'OTHER', message: warning, count: 1, locations: [] } : warning,
    ),
    version: row.version,
    versionCreatedAt: row.version_created_at.toISOString(),
    replacement: row.replacement,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toHit(row: HitRow): ChunkHit {
  return {
    chunk: {
      id: row.id,
      fileId: row.file_id,
      position: row.position,
      text: row.text,
      searchText: row.search_text,
      location: row.location,
    },
    fileName: row.file_name,
  };
}
