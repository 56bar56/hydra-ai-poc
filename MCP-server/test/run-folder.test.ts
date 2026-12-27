import { spawnSync } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { expect, it } from 'vitest';
import { createRunFolder } from '../src/run-folder.ts';
import { tempFolder } from './helpers/app.ts';

it('removes copies left by a killed run, and nothing else', async () => {
  const base = await tempFolder();
  try {
    const ended = spawnSync(process.execPath, ['-e', '']).pid;
    const keep = [`file-library-run-${process.ppid}-abc`, 'file-library-run-notes', 'other'];
    for (const name of [`file-library-run-${ended}-abc`, ...keep]) await mkdir(join(base.path, name));
    const created = await createRunFolder(base.path);
    expect((await readdir(base.path)).sort()).toEqual([...keep, basename(created)].sort());
  } finally {
    await base.remove();
  }
});
