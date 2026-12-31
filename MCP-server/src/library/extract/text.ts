import type { Section, Warning } from '../types.ts';
import type { Extraction } from './index.ts';

export function decodeText(data: Buffer, isMarkdown: boolean): Extraction {
  const { text, warnings } = decode(data);
  if (isMarkdown) {
    return {
      blocks: splitAtHeadings(text).map((section) => ({ kind: 'section', section })),
      warnings,
    };
  }
  return {
    blocks: [
      {
        kind: 'section',
        section: { text, location: { kind: 'lines', from: 1, to: countLines(text) } },
      },
    ],
    warnings,
  };
}

/** One section per Markdown heading. Joined together, the sections are exactly the original text. */
function splitAtHeadings(text: string): Section[] {
  const sections: Section[] = [];
  let headings: string[] = [];
  let current = { text: '', from: 1 };
  let line = 1;
  let fence: string | undefined;
  const finish = () => {
    if (current.text === '') return;
    const location = { kind: 'lines' as const, from: current.from, to: line - 1 };
    sections.push({
      text: current.text,
      location: headings.length > 0 ? { ...location, headings } : location,
    });
  };
  for (const lineText of text.split(/(?<=\n)/)) {
    // A "#" inside a code block is a comment, not a heading.
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(lineText)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && fence && mark.startsWith(fence)) fence = undefined;

    const heading = fence ? null : /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*\r?\n?$/.exec(lineText);
    if (heading) {
      finish();
      current = { text: '', from: line };
      headings = [...headings.slice(0, heading[1]!.length - 1), heading[2]!];
    }
    current.text += lineText;
    line++;
  }
  finish();
  return sections;
}

export function countLines(text: string): number {
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? Math.max(1, lines - 1) : lines;
}

function decode(data: Buffer): { text: string; warnings: Warning[] } {
  if (data[0] === 0xff && data[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(data), warnings: [] };
  }
  if (data[0] === 0xfe && data[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(data), warnings: [] };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(data), warnings: [] };
  } catch {
    return {
      text: new TextDecoder('windows-1255').decode(data),
      warnings: [
        {
          code: 'ENCODING_GUESSED',
          message:
            'This file is not UTF-8. It was read as Windows-1255 (older Hebrew), so check that the text looks right.',
          count: 1,
          locations: [],
        },
      ],
    };
  }
}
