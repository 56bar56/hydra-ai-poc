import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TesseractEngine } from '../src/ocr/tesseract-engine.ts';

const tesseract = vi.hoisted(() => ({
  createWorker: vi.fn(),
}));

vi.mock('tesseract.js', () => ({
  createWorker: tesseract.createWorker,
  OEM: { LSTM_ONLY: 1 },
}));

afterEach(() => {
  tesseract.createWorker.mockReset();
});

describe('TesseractEngine', () => {
  it('reports missing local language data without creating a worker', async () => {
    const engine = new TesseractEngine({ dataDir: join(tmpdir(), 'missing-ocr-data') });
    await expect(
      engine.recognize(Buffer.from('not reached'), ['eng'], new AbortController().signal),
    ).rejects.toMatchObject({ code: 'OCR_UNAVAILABLE' });
    expect(tesseract.createWorker).not.toHaveBeenCalled();
    await engine.close();
  });

  it('allows close to be called twice', async () => {
    const engine = new TesseractEngine({ dataDir: join(tmpdir(), 'missing-ocr-data') });
    await engine.close();
    await engine.close();
  });

  it('rejects an already-aborted signal before loading models', async () => {
    const engine = new TesseractEngine({ dataDir: join(tmpdir(), 'missing-ocr-data') });
    const controller = new AbortController();
    controller.abort();
    await expect(engine.recognize(Buffer.from('unused'), ['eng'], controller.signal)).rejects.toThrow(
      /abort/i,
    );
    await engine.close();
  });

  it('discards a worker after abort and uses a fresh one for the next call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ocr-engine-'));
    try {
      await writeFile(join(dir, 'eng.traineddata.gz'), '');
      const terminateFirst = vi.fn(async () => undefined);
      const terminateSecond = vi.fn(async () => undefined);
      const recognizeFirst = vi.fn(() => new Promise<never>(() => {}));
      const recognizeSecond = vi.fn(async () => ({ data: { text: 'second pass', confidence: 91 } }));
      tesseract.createWorker
        .mockResolvedValueOnce({ recognize: recognizeFirst, terminate: terminateFirst })
        .mockResolvedValueOnce({ recognize: recognizeSecond, terminate: terminateSecond });
      const engine = new TesseractEngine({ dataDir: dir });

      const controller = new AbortController();
      const first = engine.recognize(Buffer.from('first'), ['eng'], controller.signal);
      await expect.poll(() => recognizeFirst.mock.calls.length).toBe(1);
      controller.abort();
      await expect(first).rejects.toThrow(/abort/i);
      await expect.poll(() => terminateFirst.mock.calls.length).toBe(1);

      const second = await engine.recognize(Buffer.from('second'), ['eng'], new AbortController().signal);
      expect(second).toEqual({ text: 'second pass', confidence: 91 });
      expect(tesseract.createWorker).toHaveBeenCalledTimes(2);

      await engine.close();
      expect(terminateSecond).toHaveBeenCalledTimes(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
