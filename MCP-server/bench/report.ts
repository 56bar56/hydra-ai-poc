/** What is measured, in the order of the report. */
export const SEARCHES = {
  meaning: 'Meaning',
  words: 'Words',
  twoLetterWords: 'Words, two-letter word',
  both: 'Both',
  bothTwoLetterWords: 'Both, two-letter word',
};
export type SearchKind = keyof typeof SEARCHES;
export const SEARCH_KINDS = Object.keys(SEARCHES) as SearchKind[];

export const TARGET = { chunks: 200_000, ms: 300 };

/** In milliseconds. */
export interface Times {
  median: number;
  p95: number;
}

export interface BenchmarkResult {
  /** Results can only be compared when they measured the same data. */
  dataVersion: number;
  date: string;
  /** Ends in "+changes" when the code had changes that were not committed. */
  commit: string;
  machine: { cpu: string; cores: number; memoryGb: number; system: string };
  versions: { node: string; postgres: string; pgvector: string };
  /** Settings of PostgreSQL that change its speed. */
  settings: Record<string, string>;
  /** How often each question was asked. */
  rounds: number;
  sizes: { chunks: number; times: Record<SearchKind, Times> }[];
}

export function summarize(times: number[]): Times {
  const sorted = times.toSorted((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  return {
    median: (sorted[Math.floor(middle)]! + sorted[Math.ceil(middle)]!) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!,
  };
}

/** Markdown, so it can be pasted into the docs. */
export function formatResult(result: BenchmarkResult): string {
  const rows = result.sizes.flatMap(({ chunks, times }) =>
    SEARCH_KINDS.map((kind) => {
      const { median, p95 } = times[kind];
      const verdict = chunks !== TARGET.chunks ? '-' : p95 < TARGET.ms ? 'yes' : 'no';
      return [formatCount(chunks), SEARCHES[kind], formatMs(median), formatMs(p95), verdict];
    }),
  );
  return [
    `- Date: ${result.date}`,
    `- Commit: ${result.commit}`,
    ...Object.entries(circumstances(result)).map(([name, value]) => `- ${name}: ${value}`),
    '',
    table(['Chunks', 'Search', 'Median (ms)', '95th percentile (ms)', `Under ${TARGET.ms} ms`], rows),
  ].join('\n');
}

export function compareResults(before: BenchmarkResult, after: BenchmarkResult): string {
  if (before.dataVersion !== after.dataVersion) {
    throw new Error('These results measured different generated data, so they cannot be compared.');
  }
  const rows = before.sizes.flatMap(({ chunks, times }) => {
    const other = after.sizes.find((size) => size.chunks === chunks);
    if (!other) return [];
    return SEARCH_KINDS.map((kind) => [
      formatCount(chunks),
      SEARCHES[kind],
      formatChange(times[kind].median, other.times[kind].median),
      formatChange(times[kind].p95, other.times[kind].p95),
    ]);
  });
  if (rows.length === 0) throw new Error('These results have no size in common.');

  const [old, now] = [circumstances(before), circumstances(after)];
  const differences = [...new Set([...Object.keys(old), ...Object.keys(now)])]
    .filter((name) => old[name] !== now[name])
    .map((name) => `- ${name}: ${old[name] ?? 'unknown'} → ${now[name] ?? 'unknown'}`);
  return [
    `Before: ${before.commit}, ${before.date}`,
    `After: ${after.commit}, ${after.date}`,
    ...(differences.length > 0 ? ['', 'Not the same, which can also change the times:', ...differences] : []),
    '',
    table(['Chunks', 'Search', 'Median (ms)', '95th percentile (ms)'], rows),
  ].join('\n');
}

/** What can change the times besides the code. */
function circumstances(result: BenchmarkResult): Record<string, string> {
  const { machine, versions } = result;
  return {
    Machine: `${machine.cpu}, ${machine.cores} cores, ${machine.memoryGb} GB, ${machine.system}`,
    'Node.js': versions.node,
    PostgreSQL: versions.postgres,
    pgvector: versions.pgvector,
    Rounds: String(result.rounds),
    ...result.settings,
  };
}

function table(header: string[], rows: string[][]): string {
  const widths = header.map((title, i) => Math.max(title.length, ...rows.map((row) => row[i]!.length)));
  const line = (cells: string[]) => `| ${cells.map((cell, i) => cell.padEnd(widths[i]!)).join(' | ')} |`;
  return [line(header), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)].join('\n');
}

function formatChange(before: number, after: number): string {
  const percent = Math.round((after / before - 1) * 100);
  return `${formatMs(before)} → ${formatMs(after)} (${percent > 0 ? '+' : ''}${percent}%)`;
}

function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

function formatMs(ms: number): string {
  return ms < 10 ? ms.toFixed(1) : String(Math.round(ms));
}
