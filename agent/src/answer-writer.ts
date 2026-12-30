import { CodeSplitter, type Piece } from './code-splitter.ts';
import type { ChatEvent, Source } from './events.ts';

export const NOT_FOUND = 'NOT_FOUND';
const MARKER = /\[(\d+(?:\s*,\s*\d+)*)\]/;

/**
 * Turns the text of the model into events for the UI. Citations are numbered 1, 2, 3 in the order they
 * appear, and markers for sources that do not exist are removed. Code stays as it is.
 *
 * The model can take several steps, and only the last one decides whether an answer was found.
 */
export class AnswerWriter {
  readonly #sources: Source[];
  readonly #numbers = new Map<Source, number>();
  /** Anything was written, in any step. */
  #hasStarted = false;

  // These are about the current step.
  #code = new CodeSplitter();
  #waiting = '';
  /** The text since the last line break, to find the words that support it. */
  #line = '';
  #hasText = false;
  #isNotFound = false;

  /** `sources` may grow while the answer is written. */
  constructor(sources: Source[]) {
    this.#sources = sources;
  }

  /** False when the model said in its last step that the sources have no answer, or said nothing. */
  get found(): boolean {
    return this.#hasText;
  }

  /** Call it before each step of the model. */
  startStep(): void {
    this.#code = new CodeSplitter();
    this.#waiting = '';
    this.#line = '';
    this.#hasText = false;
    this.#isNotFound = false;
  }

  push(text: string): ChatEvent[] {
    return this.#pushPieces(this.#code.push(text));
  }

  /** Writes what is left. Call it at the end of each step. */
  finishStep(): ChatEvent[] {
    const events = this.#pushPieces(this.#code.finish());
    // A model that is cut off can end with a part of the word.
    if (!this.#hasText && NOT_FOUND.startsWith(this.#waiting.trim())) return events;
    return [...events, ...this.#flush()];
  }

  #pushPieces(pieces: Piece[]): ChatEvent[] {
    return pieces.flatMap(({ text, isCode }) => {
      if (!isCode) return this.#pushText(text);
      const before = this.#flush();
      return this.#isNotFound ? [] : [...before, ...this.#emit([{ type: 'delta', text }])];
    });
  }

  #pushText(text: string): ChatEvent[] {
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

  /** Writes the text that was kept back, because nothing follows that could complete it. */
  #flush(): ChatEvent[] {
    if (this.#isNotFound) return [];
    const rest = this.#waiting;
    this.#waiting = '';
    return this.#write(rest);
  }

  #write(text: string): ChatEvent[] {
    // Some models add the word after a real answer.
    return text
      .replaceAll(NOT_FOUND, '')
      .split(MARKER)
      .flatMap((part, index) => {
        if (index % 2 === 0) return part === '' ? [] : this.#emit([{ type: 'delta', text: part }]);
        return part.split(',').flatMap((number) => this.#emit(this.#cite(Number(number))));
      });
  }

  /** The first text of a step is a new paragraph, if an earlier step wrote something. */
  #emit(events: ChatEvent[]): ChatEvent[] {
    if (events.length === 0) return [];
    const isNewParagraph = this.#hasStarted && !this.#hasText;
    this.#hasStarted = true;
    this.#hasText = true;
    for (const event of events) {
      if (event.type === 'delta') this.#line = (this.#line + event.text).split('\n').at(-1)!;
    }
    return isNewParagraph ? [{ type: 'delta', text: '\n\n' }, ...events] : events;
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
  // A row of a table starts with a |. It stays whole, because a cell can have a sentence.
  const lines = passage.split(/\n+/);
  for (const part of lines.flatMap((line) => (/^\s*\|/.test(line) ? line : line.split(/(?<=[.!?])\s+/)))) {
    const sentence = part.trim();
    const sentenceWords = wordsOf(sentence);
    const shared = [...words].filter((word) => sentenceWords.has(word)).length;
    const score = shared / Math.sqrt(sentenceWords.size || 1);
    if (score > best.score) best = { sentence, score };
  }
  return best.sentence;
}

function wordsOf(text: string): Set<string> {
  // Raised digits are left out: they are footnote numbers, as in "1968²⁷".
  const words = text.toLowerCase().match(/[\p{L}\p{Nd}]+/gu) ?? [];
  // Hebrew attaches small words such as "the" and "in" to the next word.
  return new Set(words.map((word) => (/^[והבלשכמ][א-ת]{3,}$/.test(word) ? word.slice(1) : word)));
}
