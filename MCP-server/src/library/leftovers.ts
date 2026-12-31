import { readdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileRecord } from './types.ts';

// Copies are stored as <file ID>/<sha256>, and new files wait as incoming/<random ID>.
export const INCOMING = 'incoming';
const WORK = 'work';
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Removes copies that belong to no file, such as those of a server that was killed. Links are not
 * followed, and anything the library did not name itself stays, in case the folder has other files too.
 */
export async function removeLeftovers(filesDir: string, files: FileRecord[]): Promise<void> {
  const used = new Map(files.map(({ id, sha256 }) => [id, sha256]));
  for (const entry of await readdir(filesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue; // a link is not a directory here
    const folder = join(filesDir, entry.name);
    if (entry.name === INCOMING) await removeFiles(folder, (name) => ID.test(name));
    else if (entry.name === WORK) await rm(folder, { recursive: true, force: true });
    else if (ID.test(entry.name)) {
      const copy = used.get(entry.name);
      await removeFiles(folder, (name) => SHA256.test(name) && name !== copy);
      if (!copy && (await readdir(folder)).length === 0) await rmdir(folder);
    }
  }
}

async function removeFiles(folder: string, isLeftover: (name: string) => boolean): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isFile() && isLeftover(entry.name)) await rm(join(folder, entry.name), { force: true });
  }
}
