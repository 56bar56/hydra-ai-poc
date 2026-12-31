import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TurnQueue } from '../src/library/turn-queue.ts';
import { FakeEmbedder, startApp, TOKEN, type TestApp } from './helpers/app.ts';
import { createDatabase } from './helpers/database.ts';
import { makePdf } from './helpers/pdf.ts';

describe('the turn queue', () => {
  const never = new AbortController().signal;

  /** Lets jobs ask for all their turns, and returns the order in which the turns were given. */
  async function turns(jobs: { name: string; size: number }[]): Promise<string> {
    const queue = new TurnQueue(1);
    let given = '';
    await Promise.all(
      jobs.map(async ({ name, size }, order) => {
        for (let left = size; left > 0; left--) {
          await queue.run({ order, size: left }, never, async () => void (given += name));
        }
      }),
    );
    return given;
  }

  it('gives most turns to the smallest job, and every fourth to the oldest', async () => {
    expect(
      await turns([
        { name: 'L', size: 8 },
        { name: 'b', size: 3 },
        { name: 'c', size: 2 },
      ]),
    ).toBe('LccbLbbLLLLLL');
  });

  it('never runs more turns at once than it has slots, also after errors', async () => {
    const queue = new TurnQueue(2);
    let running = 0;
    let most = 0;
    const task = async (order: number) => {
      most = Math.max(most, ++running);
      await sleep(1);
      running--;
      if (order % 2) throw new Error('failed');
    };
    const jobs = Array.from({ length: 10 }, (_, order) =>
      queue.run({ order, size: 1 }, never, () => task(order)),
    );
    const results = await Promise.allSettled(jobs);
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(5);
    expect(most).toBe(2);
  });

  it('forgets a waiting job at once when it is stopped', async () => {
    const queue = new TurnQueue(1);
    let finish!: () => void;
    const first = queue.run({ order: 1, size: 1 }, never, () => new Promise<void>((done) => (finish = done)));
    const stop = new AbortController();
    const second = queue.run({ order: 2, size: 1 }, stop.signal, async () => expect.unreachable());
    await sleep(5);
    stop.abort(new Error('stopped'));
    await expect(second).rejects.toThrow('stopped');
    finish();
    await first;
    expect(await queue.run({ order: 3, size: 1 }, never, async () => 'next')).toBe('next');
  });

  it('starts nothing while it may not, until it is woken', async () => {
    let open = false;
    const queue = new TurnQueue(1, () => open);
    let started = false;
    const job = queue.run({ order: 1, size: 1 }, never, async () => void (started = true));
    await sleep(5);
    expect(started).toBe(false);
    open = true;
    queue.wake();
    await job;
    expect(started).toBe(true);
  });
});

/** A slow model that remembers how many batches it got at once. */
class SlowEmbedder extends FakeEmbedder {
  delay = 200;
  most = 0;
  #running = 0;

  override async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    this.most = Math.max(this.most, ++this.#running);
    try {
      await sleep(this.delay, undefined, { signal }).catch(() => signal?.throwIfAborted());
      return await super.embed(texts, signal);
    } finally {
      this.#running--;
    }
  }
}

describe('a long document', () => {
  let app: TestApp;
  let embedder: SlowEmbedder;
  let long: string;
  const pages = (count: number, word: string) =>
    makePdf(Array.from({ length: count }, (_, i) => `${word} page ${i + 1}`));
  const file = async (id: string) => (await app.api(`/api/files/${id}`)).body;
  const request = async (path: string, init: RequestInit) => {
    const response = await fetch(app.url + path, { ...init, headers: { authorization: `Bearer ${TOKEN}` } });
    return response.status;
  };
  const replace = (id: string, name: string, text: string) => {
    const form = new FormData();
    form.append('file', new Blob([text]), name);
    return request(`/api/documents/${id}/replacement`, { method: 'POST', body: form });
  };

  beforeEach(async () => {
    embedder = new SlowEmbedder();
    app = await startApp({}, embedder);
    long = (await app.upload('long.pdf', pages(1000, 'long'))).body.file.id;
    while ((await file(long)).progress.percent < 25) await sleep(20);
  }, 60_000);
  afterEach(() => app.close());

  it('lets a short one go first, then finishes, with rising progress for both', async () => {
    const short = (await app.upload('short.pdf', pages(5, 'short'))).body.file.id;
    const seen: Record<string, number[]> = { [long]: [], [short]: [] };
    const look = async (id: string) => {
      const { status, progress } = await file(id);
      seen[id]!.push(status === 'ready' ? 100 : progress.percent);
      return status;
    };
    while ((await look(short)) !== 'ready') await look(long);
    expect(await look(long)).toBe('processing');

    embedder.delay = 0;
    while ((await look(long)) !== 'ready') await sleep(5);
    for (const percents of Object.values(seen)) {
      expect(percents).toEqual(percents.toSorted((a, b) => a - b));
    }
    expect(embedder.most).toBe(1);
    expect((await app.readAll(long)).match(/long page/g)).toHaveLength(1000);
  }, 60_000);

  it('still finishes while short ones keep coming', async () => {
    embedder.delay = 5;
    const shorts: string[] = [];
    while ((await file(long)).status !== 'ready') {
      let waiting = 0;
      for (const id of shorts) if ((await file(id)).status !== 'ready') waiting++;
      // Always more short documents than the model can take before the next look.
      while (waiting < 10) {
        shorts.push((await app.upload(`${shorts.length}.md`, `short text ${shorts.length}`)).body.file.id);
        waiting++;
      }
    }
    expect(shorts.length).toBeGreaterThan(10);
    embedder.delay = 0;
    for (const id of shorts) expect((await app.waitFor(id)).status).toBe('ready');
    expect(embedder.most).toBe(1);
  }, 60_000);

  it('can be deleted, replaced and retried while it is halfway', async () => {
    const other = (await app.upload('other.pdf', pages(1000, 'other'))).body.file.id;
    while ((await file(other)).progress.percent < 20) await sleep(20);
    // Both were read, and wait for turns of the model.
    expect(await replace(long, 'new.md', 'the new text')).toBe(202);
    expect(await request(`/api/files/${other}`, { method: 'DELETE' })).toBe(200);
    expect(await app.waitFor(long)).toMatchObject({ name: 'new.md', status: 'ready' });
    expect(await app.readAll(long)).toBe('the new text');
    expect((await app.api('/api/files')).body.total).toBe(1);

    embedder.isDown = true;
    const failed = (await app.upload('again.pdf', pages(1000, 'again'))).body.file.id;
    expect((await app.waitFor(failed)).status).toBe('failed');
    embedder.isDown = false;
    embedder.delay = 0;
    expect(await request(`/api/documents/${failed}/retry`, { method: 'POST' })).toBe(202);
    expect((await app.waitFor(failed)).status).toBe('ready');
  }, 60_000);

  it('is added once when it is uploaded twice at the same moment', async () => {
    const twice = await Promise.all([1, 2].map(() => app.upload('twice.pdf', pages(20, 'twice'))));
    expect(new Set(twice.map(({ body }) => body.file.id)).size).toBe(1);
    expect((await app.api('/api/files')).body.total).toBe(2);
  }, 60_000);
});

describe('a short document next to a long one, on PostgreSQL', () => {
  // The memory store saves at once, so it cannot show a job that is still saving and misses its turn.
  it('keeps its turns while its progress is saved', async () => {
    const database = await createDatabase();
    const embedder = new FakeEmbedder();
    const app = await startApp({ store: 'postgres' }, embedder, database.url);
    try {
      const upload = async (name: string, batches: number) => {
        const pdf = makePdf(Array.from({ length: batches * 16 }, (_, i) => `${name} page ${i + 1}`));
        return (await app.upload(`${name}.pdf`, pdf)).body.file.id as string;
      };
      const stage = async (id: string) => (await app.api(`/api/files/${id}`)).body.progress?.stage;
      const release = embedder.pause();
      const long = await upload('long', 12);
      await expect.poll(() => stage(long)).toBe('embedding');
      const short = await upload('short', 4);
      await expect.poll(() => stage(short)).toBe('chunking');
      release();
      for (const id of [short, long]) expect((await app.waitFor(id)).status).toBe('ready');

      const turns = embedder.embedded.filter((_, i) => i % 16 === 0).map((text) => text[0]);
      const untilShortIsDone = turns.slice(turns.indexOf('s'), turns.lastIndexOf('s'));
      // Only every fourth turn goes to the oldest document.
      expect(untilShortIsDone.filter((name) => name === 'l').length).toBeLessThanOrEqual(1);
    } finally {
      await app.close();
      await database.drop();
    }
  });
});
