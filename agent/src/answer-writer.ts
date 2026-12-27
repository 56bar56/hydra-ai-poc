import type { ChatEvent, Source } from './events.ts';

export const NOT_FOUND = 'NOT_FOUND';
const MARKER = /\[(\d+(?:\s*,\s*\d+)*)\]/;

/**
 * Turns the text of the model into events for the UI. Citations are numbered 1, 2, 3 in the order they
 * appear, and markers for sources that do not exist are removed.
 */
export class AnswerWriter {
  readonly #sources: Source[];
  readonly #numbers = new Map<Source, number>();
  #waiting = '';
  /** The text since the last line break, to find the words that support it. */
  #line = '';
  #hasText = false;
  #isNotFound = false;

  /** `sources` may grow while the answer is written. */
  constructor(sources: Source[]) {
    this.#sources = sources;
  }

  /** False when the model said that the sources have no answer, or said nothing. */
  get found(): boolean {
    return this.#hasText;
  }

  push(text: string): ChatEvent[] {
    if (this.#isNotFound) return [];
    this.#waiting += text;
    if (!this.#hasText) {
      this.#waiting = this.#waiting.trimStart();
      if (this.#waiting.startsWith(NOT_FOUND)) this.#isNotFound = true;
      if (this.#isNotFound || NOT_FOUND.startsWith(this.#waiting)) return [];
    }
    // Keep back a marker or NOT_FOUND that has not fully arrived.
    const end = this.#waiting.search(/\s*(?:\[[\d,\s]*|N[OT_FUND]*)$/);
    const ready = end === -1 ? this.#waiting : this.#waiting.slice(0, end);
    this.#waiting = this.#waiting.slice(ready.length);
    return this.#write(ready);
  }

  /** Writes what is left. Call it when the model has finished. */
  finish(): ChatEvent[] {
    if (this.#isNotFound || (!this.#hasText && NOT_FOUND.startsWith(this.#waiting.trim()))) return [];
    const rest = this.#waiting;
    this.#waiting = '';
    return this.#write(rest);
  }

  #write(text: string): ChatEvent[] {
    const events: ChatEvent[] = [];
    // Some models add the word after a real answer.
    text
      .replaceAll(NOT_FOUND, '')
      .split(MARKER)
      .forEach((part, index) => {
        if (index % 2 === 0) {
          if (part === '') return;
          this.#hasText = true;
          this.#line = (this.#line + part).split('\n').at(-1)!;
          events.push({ type: 'delta', text: part });
          return;
        }
        for (const number of part.split(',')) events.push(...this.#cite(Number(number)));
      });
    return events;
  }

  #cite(sourceNumber: number): ChatEvent[] {
    const source = this.#sources[sourceNumber - 1];
    if (!source) return [];
    const known = this.#numbers.get(source);
    if (known) return [{ type: 'delta', text: `[${known}]` }];
    const number = this.#numbers.size + 1;
    this.#numbers.set(source, number);
    const quote = findQuote(source.passage, this.#line);
    return [
      { type: 'citation', number, ...source, quote },
      { type: 'delta', text: `[${number}]` },
    ];
  }
}

/** The sentence in the passage that shares the most words with the claim, or else the whole passage. */
export function findQuote(passage: string, claim: string): string {
  // Only the last sentence of the line belongs to the marker.
  const words = wordsOf(
    claim
      .trim()
      .split(/(?<=[.!?])\s+/)
      .at(-1)!,
  );
  let best = { sentence: passage, score: 0 };
  for (const part of passage.split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = part.trim();
    const sentenceWords = wordsOf(sentence);
    const shared = [...words].filter((word) => sentenceWords.has(word)).length;
    const score = shared / Math.sqrt(sentenceWords.size || 1);
    if (score > best.score) best = { sentence, score };
  }
  return best.sentence;
}

function wordsOf(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  // Hebrew attaches small words such as "the" and "in" to the next word.
  return new Set(words.map((word) => (/^[והבלשכמ][א-ת]{3,}$/.test(word) ? word.slice(1) : word)));
}
