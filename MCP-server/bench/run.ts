import { execFileSync } from 'node:child_process';
import { arch, availableParallelism, cpus, platform, totalmem } from 'node:os';
import { Client } from 'pg';
import { queryTerms } from '../src/library/clean-text.ts';
import type { Embedder } from '../src/library/embedder.ts';
import { CANDIDATES, Library } from '../src/library/library.ts';
import type { LibraryStore } from '../src/library/store.ts';
import { PostgresStore } from '../src/stores/postgres-store.ts';
import {
  DATA_VERSION,
  EMBEDDING_MODEL,
  makeDocuments,
  makeQuestions,
  type Question,
} from './generated-library.ts';
import { summarize, type BenchmarkResult, type SearchKind, type Times } from './report.ts';

/** Settings of PostgreSQL that change how fast it searches. */
const SETTINGS = [
  'shared_buffers',
  'effective_cache_size',
  'work_mem',
  'max_parallel_workers_per_gather',
  'random_page_cost',
  'jit',
];

export interface BenchmarkOptions {
  /** An empty database that only this benchmark uses. */
  databaseUrl: string;
  /** Numbers of chunks, from small to large. */
  sizes: number[];
  /** How often each question is asked. */
  rounds: number;
  log: (message: string) => void;
}

/** Fills the database step by step, and measures the searches at each size. */
export async function runBenchmark(options: BenchmarkOptions): Promise<BenchmarkResult> {
  const { databaseUrl, sizes, rounds, log } = options;
  const store = await PostgresStore.open({ databaseUrl, embeddingModel: EMBEDDING_MODEL });
  const client = new Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    const measured: BenchmarkResult['sizes'] = [];
    let filled = 0;
    for (const chunks of sizes) {
      log(`Adding documents up to ${chunks} chunks`);
      for (const { file, content } of makeDocuments(chunks, filled)) {
        await store.createFile(file);
        await store.commitContent(file, content);
      }
      filled = chunks;
      // PostgreSQL does this by itself after a while. Waiting for that would make the times differ per run.
      await client.query('VACUUM ANALYZE');
      log(`Searching ${chunks} chunks`);
      measured.push({ chunks, times: await measureSearches(store, rounds) });
    }
    return {
      dataVersion: DATA_VERSION,
      date: new Date().toISOString(),
      commit: readCommit(),
      machine: {
        cpu: cpus()[0]?.model ?? 'unknown',
        cores: availableParallelism(),
        memoryGb: Math.round(totalmem() / 1024 ** 3),
        system: `${platform()} ${arch()}`,
      },
      ...(await readDatabase(client)),
      rounds,
      sizes: measured,
    };
  } finally {
    await client.end();
    await store.close();
  }
}

async function measureSearches(store: LibraryStore, rounds: number): Promise<Record<SearchKind, Times>> {
  const { ordinary, twoLetters } = makeQuestions();
  const library = libraryWithoutModel(store, [...ordinary, ...twoLetters]);
  const byMeaning = ({ embedding }: Question) => store.searchByMeaning(embedding, CANDIDATES);
  const byWords = ({ text }: Question) => store.searchByWords(queryTerms(text), CANDIDATES);
  const byBoth = ({ text }: Question) => library.search(text, CANDIDATES);
  return {
    meaning: await measure(ordinary, byMeaning, rounds),
    words: await measure(ordinary, byWords, rounds),
    twoLetterWords: await measure(twoLetters, byWords, rounds),
    both: await measure(ordinary, byBoth, rounds),
    bothTwoLetterWords: await measure(twoLetters, byBoth, rounds),
  };
}

/** Asks one question at a time. The first round only fills the caches and does not count. */
async function measure(
  questions: Question[],
  search: (question: Question) => Promise<unknown[]>,
  rounds: number,
): Promise<Times> {
  const times: number[] = [];
  for (let round = 0; round <= rounds; round++) {
    for (const question of questions) {
      const start = performance.now();
      const hits = await search(question);
      const time = performance.now() - start;
      if (hits.length === 0) throw new Error(`"${question.text}" found nothing, so its time says nothing.`);
      if (round > 0) times.push(time);
    }
  }
  return summarize(times);
}

/** The real search of the library, with ready vectors in place of the embedding model. */
function libraryWithoutModel(store: LibraryStore, questions: Question[]): Library {
  const vectors = new Map(questions.map(({ text, embedding }) => [text, embedding]));
  const embedder: Embedder = {
    model: EMBEDDING_MODEL,
    embed: async (texts) => texts.map((text) => vectors.get(text)!),
  };
  return new Library({
    store,
    embedder,
    filesDir: '', // searching reads no files
    allowedFolders: [],
    codeExtensions: [],
    maxFileBytes: 0,
    logError: () => undefined,
  });
}

async function readDatabase(client: Client): Promise<Pick<BenchmarkResult, 'versions' | 'settings'>> {
  const { rows: versions } = await client.query<{ postgres: string; pgvector: string }>(
    `SELECT current_setting('server_version') AS postgres, extversion AS pgvector
     FROM pg_extension WHERE extname = 'vector'`,
  );
  const { rows: settings } = await client.query<{ name: string; value: string }>(
    'SELECT name, current_setting(name) AS value FROM unnest($1::text[]) name',
    [SETTINGS],
  );
  return {
    versions: { node: process.versions.node, ...versions[0]! },
    settings: Object.fromEntries(settings.map(({ name, value }) => [name, value])),
  };
}

function readCommit(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
  return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') === '' ? '' : '+changes');
}
