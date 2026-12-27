import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { startApp, TOKEN } from './helpers/app.ts';

it('the harness example runs from upload to delete', async () => {
  const app = await startApp();
  try {
    const example = join(import.meta.dirname, '../examples/harness-client.ts');
    const { stdout } = await promisify(execFile)(process.execPath, [example], {
      env: { ...process.env, LIBRARY_URL: app.url, LIBRARY_API_TOKEN: TOKEN },
    });
    expect(stdout).toMatch(
      /Uploaded[\s\S]*Ready[\s\S]*search_files[\s\S]*Found in "נוהל דוגמה.txt", line 1[\s\S]*Deleted/,
    );
    expect((await app.api('/api/files')).body.total).toBe(0);
  } finally {
    await app.close();
  }
});
