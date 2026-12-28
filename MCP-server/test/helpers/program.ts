import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { TOKEN } from './app.ts';

const MAIN = join(import.meta.dirname, '../../dist/main.js');

/** Starts the built server, as a user or Claude Code would. The config file goes in `folder`. */
export async function startProgram(
  folder: string,
  settings: object,
  databaseUrl: string,
  mode: 'http' | 'stdio' = 'http',
) {
  const config = join(folder, `${randomUUID()}.json`);
  await writeFile(config, JSON.stringify({ port: 0, ...settings }));
  const child = spawn(process.execPath, [MAIN, ...(mode === 'stdio' ? ['--stdio'] : [])], {
    cwd: folder,
    env: {
      ...process.env,
      LIBRARY_CONFIG: config,
      LIBRARY_DATABASE_URL: databaseUrl,
      LIBRARY_API_TOKEN: TOKEN,
    },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => (stdout += data));
  child.stderr.on('data', (data) => (stderr += data));
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
  return {
    /** Waits until it runs, and returns its address. */
    url: async () => {
      await expect.poll(() => stderr, { timeout: 15_000 }).toContain('Ready.');
      return /MCP: (\S+)\/mcp/.exec(stderr)![1]!;
    },
    kill: () => {
      child.kill('SIGKILL');
      return exited;
    },
    exited,
    send: (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`),
    stdout: () => stdout,
    stderr: () => stderr,
  };
}
