/** Moves a cut so that it does not split an emoji or a Windows line break. */
export function safeCut(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index;
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);
  const splitsPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  const splitsLineBreak = before === 0x0d && after === 0x0a;
  return splitsPair || splitsLineBreak ? index - 1 : index;
}

/** The best place to end a piece that starts at `start` and may be at most `max` long. */
export function findCut(text: string, start: number, max: number, separators: string[]): number {
  const limit = start + max;
  if (limit >= text.length) return text.length;
  const earliest = start + Math.floor(max * 0.6);
  for (const separator of separators) {
    const at = text.lastIndexOf(separator, limit - separator.length);
    if (at >= earliest) return at + separator.length;
  }
  return safeCut(text, limit);
}
