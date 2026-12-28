import { describe, expect, it } from 'vitest';
import { compareResults, formatResult, summarize, type BenchmarkResult } from '../bench/report.ts';

const time = { median: 10, p95: 20 };
const result: BenchmarkResult = {
  dataVersion: 1,
  date: '2026-12-28T10:00:00.000Z',
  commit: 'aaaaaaa',
  machine: { cpu: 'Test CPU', cores: 8, memoryGb: 32, system: 'linux x64' },
  versions: { node: '24.0.0', postgres: '18.1', pgvector: '1.0.0' },
  settings: { shared_buffers: '128MB', work_mem: '4MB' },
  rounds: 5,
  sizes: [
    {
      chunks: 200_000,
      times: {
        meaning: { median: 200, p95: 280 },
        words: time,
        twoLetterWords: time,
        both: { median: 210, p95: 290 },
        bothTwoLetterWords: { median: 400, p95: 500 },
      },
    },
  ],
};
const size = result.sizes[0]!;
/** The first row that starts with this text, without the spaces that line up the columns. */
const row = (text: string, start: string) =>
  text
    .replace(/ +/g, ' ')
    .split('\n')
    .find((line) => line.startsWith(`| ${start}`));

describe('the summary of measured times', () => {
  it('gives the median and the 95th percentile, in any order', () => {
    const times = Array.from({ length: 100 }, (_, i) => 100 - i); // 100 down to 1
    expect(summarize(times)).toEqual({ median: 50.5, p95: 95 });
    expect(summarize([9, 1, 5])).toEqual({ median: 5, p95: 9 });
  });
});

describe('the report of one result', () => {
  it('shows every search, and whether it is under 300 ms at 200,000 chunks', () => {
    const report = formatResult(result);
    expect(row(report, '200,000 | Meaning')).toMatch('200 | 280 | yes');
    expect(row(report, '200,000 | Both, two-letter word')).toMatch('400 | 500 | no');
    for (const detail of ['aaaaaaa', 'Test CPU', '18.1', '1.0.0', 'shared_buffers']) {
      expect(report).toContain(detail);
    }
  });

  it('gives no verdict for a smaller library', () => {
    const report = formatResult({ ...result, sizes: [{ ...size, chunks: 5000 }] });
    expect(row(report, '5,000 | Meaning')).toMatch('280 | - |');
  });
});

describe('comparing two results', () => {
  const faster: BenchmarkResult = {
    ...result,
    commit: 'bbbbbbb',
    sizes: [
      { chunks: 5000, times: size.times },
      { ...size, times: { ...size.times, meaning: { median: 50, p95: 350 } } },
    ],
  };

  it('shows the change of each time, for the sizes that both have', () => {
    const report = compareResults(result, faster);
    expect(row(report, '200,000 | Meaning')).toMatch('200 → 50 (-75%) | 280 → 350 (+25%)');
    expect(report).toContain('aaaaaaa');
    expect(report).toContain('bbbbbbb');
    expect(row(report, '5,000')).toBeUndefined();
    expect(report).not.toContain('Not the same');
  });

  it('warns when something else than the code differs', () => {
    const other = { ...faster, settings: { ...result.settings, work_mem: '64MB' } };
    expect(compareResults(result, other)).toMatch(/Not the same.*\n.*work_mem: 4MB → 64MB/);
  });

  it('refuses results of different data, or without a common size', () => {
    expect(() => compareResults(result, { ...faster, dataVersion: 2 })).toThrow(/different generated data/);
    expect(() => compareResults(result, { ...faster, sizes: [faster.sizes[0]!] })).toThrow(/no size/);
  });
});
