import type { OcrLanguage } from '../../src/config.ts';
import type { OcrEngine, OcrEngineResult } from '../../src/ocr/types.ts';

export class FakeOcrEngine implements OcrEngine {
  readonly calls: { languages: OcrLanguage[] }[] = [];
  readonly #responses: Array<string | Error>;
  readonly #defaultText: string;

  constructor(responses: Array<string | Error> = [], defaultText = '') {
    this.#responses = [...responses];
    this.#defaultText = defaultText;
  }

  async recognize(
    _png: Buffer,
    languages: readonly OcrLanguage[],
    signal: AbortSignal,
  ): Promise<OcrEngineResult> {
    if (signal.aborted) throw signal.reason;
    this.calls.push({ languages: [...languages] });
    const next = this.#responses.shift() ?? this.#defaultText;
    if (next instanceof Error) throw next;
    return { text: next, confidence: next === '' ? 0 : 92 };
  }

  async close(): Promise<void> {}
}
