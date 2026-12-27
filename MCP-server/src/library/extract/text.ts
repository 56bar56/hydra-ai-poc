import type { Extraction } from './index.ts';

export function decodeText(data: Buffer): Extraction {
  const { text, warnings } = decode(data);
  return { sections: [{ text, location: { kind: 'lines', from: 1, to: countLines(text) } }], warnings };
}

export function countLines(text: string): number {
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? Math.max(1, lines - 1) : lines;
}

function decode(data: Buffer): { text: string; warnings: string[] } {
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
        'This file is not UTF-8. It was read as Windows-1255 (older Hebrew), so check that the text looks right.',
      ],
    };
  }
}
