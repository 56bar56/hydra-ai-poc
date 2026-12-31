export interface Piece {
  text: string;
  isCode: boolean;
}

/** Spaces, quote signs and list markers that can stand before a code block. */
const BEFORE_BLOCK = String.raw`(?:[ \t]*(?:>|[-*+][ \t]|\d+[.)][ \t]))*[ \t]*`;
/** \`\`\` or ~~~ with an optional language. After backticks, the language has no backticks. */
const FENCE = new RegExp(`^${BEFORE_BLOCK}(\`{3,}(?=[^\`]*$)|~{3,})`);
/** The start of a line that could still become a fence. */
const MAYBE_FENCE = new RegExp(`^${BEFORE_BLOCK}(?:\\d+[.)]?|[-*+]|\`{1,2}|~{1,2}|\`{3,}[^\`]*|~{3,}.*)?$`);
/** Inline code cannot continue after an empty line, or into a heading, a list, a quote, a table row or a block. */
const PARAGRAPH_END = /\n[ \t]*(?:\n|#{1,6}[ \t]|>|[-*+][ \t]|\d+[.)][ \t]|\||`{3}|~{3})/;

/**
 * Tells Markdown code apart from other text while the text arrives. It waits only where the next words decide:
 * after a backtick, until it is closed or its paragraph ends. A backtick that is never closed is ordinary text,
 * but a code block that is never closed goes on until the end, as in the UI.
 */
export class CodeSplitter {
  #waiting = '';
  #isLineStart = true;
  /** The backticks or tildes that opened the code block. */
  #fence = '';

  push(text: string): Piece[] {
    this.#waiting += text;
    return this.#split(false);
  }

  /** Returns what is left. Call it when no more text comes. */
  finish(): Piece[] {
    return this.#split(true);
  }

  #split(isEnd: boolean): Piece[] {
    const pieces: Piece[] = [];
    const take = (length: number, isCode: boolean) => {
      const text = this.#waiting.slice(0, length);
      this.#waiting = this.#waiting.slice(length);
      if (text !== '') this.#isLineStart = text.endsWith('\n');
      const last = pieces.at(-1);
      if (last?.isCode === isCode) last.text += text;
      else if (text !== '') pieces.push({ text, isCode });
    };

    while (this.#waiting !== '') {
      const newline = this.#waiting.indexOf('\n');
      const isWholeLine = newline !== -1 || isEnd;
      const line = newline === -1 ? this.#waiting : this.#waiting.slice(0, newline);
      const lineLength = newline === -1 ? line.length : newline + 1;

      if (this.#fence) {
        if (this.#isLineStart && !isWholeLine && /^[ \t>]*[`~]*[ \t\r]*$/.test(line)) break; // may close the block
        const closes = this.#isLineStart && this.#isClosing(line);
        take(lineLength, true);
        if (closes) this.#fence = '';
        continue;
      }
      if (this.#isLineStart) {
        if (!isWholeLine && MAYBE_FENCE.test(line)) break;
        const fence = FENCE.exec(line)?.[1];
        if (fence) {
          this.#fence = fence;
          take(lineLength, true);
          continue;
        }
      }

      const tick = line.indexOf('`');
      if (tick === -1) {
        // A backslash at the end may belong to a backtick that is still to come.
        const open = isWholeLine ? 0 : /\\*$/.exec(line)![0].length;
        take(lineLength - open, false);
        if (open > 0) break;
        continue;
      }
      if (/\\*$/.exec(line.slice(0, tick))![0].length % 2 === 1) {
        take(tick + 1, false); // \` is a normal character
        continue;
      }
      take(tick, false);

      const length = this.#inlineCodeLength(isEnd);
      if (length === null) break;
      if (length > 0) take(length, true);
      else take(/^`+/.exec(this.#waiting)![0].length, false);
    }
    return pieces;
  }

  #isClosing(line: string): boolean {
    const run = /^[ \t>]*(`+|~+)[ \t\r]*$/.exec(line)?.[1];
    return run !== undefined && run[0] === this.#fence[0] && run.length >= this.#fence.length;
  }

  /** The waiting text starts with a backtick. Returns 0 if it opens no code, and null if that is not known yet. */
  #inlineCodeLength(isEnd: boolean): number | null {
    const end = PARAGRAPH_END.exec(this.#waiting)?.index;
    const paragraph = this.#waiting.slice(0, end);
    const runs = [...paragraph.matchAll(/`+/g)];
    const opening = runs[0]![0].length;
    const isOpen = !isEnd && end === undefined;
    // A run at the very end can still get longer.
    const canGrow = (run: RegExpExecArray) => isOpen && run.index + run[0].length === paragraph.length;
    if (canGrow(runs[0]!)) return null;
    const closing = runs.slice(1).find((run) => run[0].length === opening && !canGrow(run));
    if (closing) return closing.index + opening;
    return isOpen ? null : 0;
  }
}

/** Changes the text outside code. */
export function mapOutsideCode(text: string, change: (text: string) => string): string {
  const splitter = new CodeSplitter();
  return [...splitter.push(text), ...splitter.finish()]
    .map((piece) => (piece.isCode ? piece.text : change(piece.text)))
    .join('');
}
