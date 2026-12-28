import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

/** PostgreSQL from docker-compose.yml. The tests and the benchmark make their own databases in it and touch no other. */
export const SERVER_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://library:local-dev-only@127.0.0.1:5433/library';

/** Makes a new, empty database. */
export async function createDatabase(
  prefix = 'test',
): Promise<{ name: string; url: string; drop: () => Promise<void> }> {
  const name = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  await onServer(`CREATE DATABASE ${name}`);
  const url = new URL(SERVER_URL);
  url.pathname = name;
  return { name, url: url.href, drop: () => onServer(`DROP DATABASE ${name} WITH (FORCE)`) };
}

async function onServer(sql: string): Promise<void> {
  const client = new Client({ connectionString: SERVER_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (error) {
    throw new Error('This needs PostgreSQL. Start it with: docker compose up -d --wait postgres', {
      cause: error,
    });
  }
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}
