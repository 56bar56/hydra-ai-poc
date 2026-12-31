import type { Warning } from '../types.ts';

/** A warning that has no code of its own yet, such as the ones from OCR. */
export function otherWarning(message: string, count = 1): Warning {
  return { code: 'OTHER', message, count, locations: [] };
}
