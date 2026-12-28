import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createDatabase } from '../test/helpers/database.ts';
import { checkSize, SIZE_STEP } from './generated-library.ts';
import { compareResults, formatResult, type BenchmarkResult } from './report.ts';
import { runBenchmark } from './run.ts';

const EVERYDAY_SIZES = [1000, 5000];
const FULL_SIZES = [10_000, 50_000, 200_000];

const USAGE = `Measures how fast the PostgreSQL store searches, in a database of its own that is deleted afterwards.

  pnpm bench                                Small sizes, in about a minute
  pnpm bench --full                         Up to 200,000 chunks
  pnpm bench --sizes 1000,20000             Other sizes, in multiples of ${SIZE_STEP}
  pnpm bench --compare before.json after.json

  --rounds 3    How often each question is asked
  --out FOLDER  Where to save the result`;

/** Set by Ctrl+C and similar. Deleting the database then breaks the running search, which is no error. */
let isStopped = false;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      full: { type: 'boolean' },
      compare: { type: 'boolean' },
      sizes: { type: 'string' },
      rounds: { type: 'string', default: '3' },
      out: { type: 'string', default: join(import.meta.dirname, 'results') },
    },
  });
  if (values.help) return console.log(USAGE);
  if (values.compare) {
    if (positionals.length !== 2) throw new Error('Give two saved results to compare.');
    const [before, after] = await Promise.all(positionals.map(readResult));
    return console.log(compareResults(before!, after!));
  }
  if (positionals.length > 0) throw new Error(`Unknown argument "${positionals[0]}". See pnpm bench --help.`);

  const sizes = values.sizes?.split(',').map(toCount) ?? (values.full ? FULL_SIZES : EVERYDAY_SIZES);
  sizes.forEach(checkSize); // before a database is made
  const rounds = toCount(values.rounds);

  const database = await createDatabase('bench');
  console.error(`Using the new database ${database.name}`);
  const stop = () => {
    isStopped = true;
    void database.drop().finally(() => process.exit(130));
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, stop);
  try {
    const result = await runBenchmark({
      databaseUrl: database.url,
      sizes: [...new Set(sizes)].sort((a, b) => a - b),
      rounds,
      log: (message) => console.error(message),
    });
    await mkdir(values.out, { recursive: true });
    const path = join(values.out, `${result.date.replace(/[:.]/g, '-')}.json`);
    await writeFile(path, `${JSON.stringify(result, null, 2)}\n`);
    console.log(formatResult(result));
    console.error(`Saved in ${path}`);
  } finally {
    if (!isStopped) await database.drop();
  }
}

function toCount(text: string): number {
  const count = Number(text);
  if (!Number.isInteger(count) || count < 1) throw new Error(`"${text}" is not a whole number above 0.`);
  return count;
}

async function readResult(path: string): Promise<BenchmarkResult> {
  const result = JSON.parse(await readFile(path, 'utf8')) as BenchmarkResult;
  if (!Array.isArray(result.sizes)) throw new Error(`${path} is not a saved benchmark result.`);
  return result;
}

await main().catch((error: unknown) => {
  if (isStopped) return;
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
