import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { ConfigError } from './library/errors.ts';
import { DEFAULT_CODE_EXTENSIONS } from './library/file-types.ts';
import { readAccess, type Access } from './login.ts';
import { STORE_NAMES } from './stores/index.ts';

/** The UI's dev server. Vite uses the second port when the first one is taken. */
const UI_ORIGINS = ['http://localhost:5173', 'http://localhost:5174'];
/** Always the same place, wherever the server is started, because it belongs to one database. */
const DEFAULT_FILES_FOLDER = join(import.meta.dirname, '../library-files');
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

/** Names without a dot, such as "ollama", are Docker services. Internet addresses always have a dot or a colon. */
const isLocalHost = (name: string) => LOCAL_HOSTS.includes(name) || /^[a-z][a-z0-9-]*$/.test(name);

const configSchema = z.strictObject({
  allowedFolders: z.array(z.string().min(1)).default([]),
  maxFileSizeMb: z.number().positive().max(500).default(50),
  codeExtensions: z.array(z.string().regex(/^\.[a-z0-9]+$/)).default(DEFAULT_CODE_EXTENSIONS),
  /** Change it only in a container. Other computers could reach the server. */
  host: z.string().min(1).default('127.0.0.1'),
  /** Names besides localhost that callers may use, such as the name of a Docker service. */
  allowedHosts: z.array(z.string().min(1)).default([]),
  port: z.int().min(0).max(65_535).default(3717),
  allowedOrigins: z.array(z.url().transform((url) => new URL(url).origin)).default(UI_ORIGINS),
  ollamaUrl: z
    .url()
    .refine((url) => URL.canParse(url) && isLocalHost(new URL(url).hostname), {
      message:
        'must be on this computer (127.0.0.1, localhost or a Docker service), because file text is sent to it',
    })
    .default('http://127.0.0.1:11434'),
  embeddingModel: z.string().min(1).default('bge-m3'),
  store: z.enum(STORE_NAMES).default('postgres'),
  /** Our copies of the original files. The "memory" store uses a temporary folder instead. */
  filesFolder: z.string().min(1).default(DEFAULT_FILES_FOLDER),
});

export type Config = z.output<typeof configSchema>;

export function parseConfig(value: unknown): Config {
  const result = configSchema.safeParse(value);
  if (result.success) return result.data;
  throw new ConfigError(`The config is not valid:\n${z.prettifyError(result.error)}`);
}

/** Reads the file named in LIBRARY_CONFIG, or library.config.json in the current folder. */
export function loadConfig(): Config {
  const chosen = process.env.LIBRARY_CONFIG;
  const path = resolve(chosen ?? 'library.config.json');
  if (!existsSync(path)) {
    if (chosen) throw new ConfigError(`LIBRARY_CONFIG points to a file that does not exist: ${path}`);
    return parseConfig({});
  }
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new ConfigError(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  const config = parseConfig(value);
  return { ...config, filesFolder: resolve(dirname(path), config.filesFolder) };
}

/** The connection has a password, so it comes from the environment and not from the config file. */
export function loadDatabaseUrl(): string {
  const url = process.env.LIBRARY_DATABASE_URL?.trim() ?? '';
  if (/^postgres(ql)?:\/\//.test(url) && URL.canParse(url)) return url;
  throw new ConfigError(
    'The "postgres" store needs the environment variable LIBRARY_DATABASE_URL, such as postgres://user:password@127.0.0.1:5433/library. The README explains how to start PostgreSQL. To try the server without a database, set "store": "memory" in library.config.json. Everything is then lost when it stops.',
  );
}

/** How people are recognised. It has secrets, or depends on the login system, so it comes from the environment. */
export function loadAccess({ host }: Config, env: NodeJS.ProcessEnv = process.env): Access {
  const access = readAccess(env);
  if ('problem' in access) throw new ConfigError(access.problem);
  if ('token' in access && !LOCAL_HOSTS.includes(host)) {
    throw new ConfigError(
      `"host" is ${host}, so other computers may reach this server. That needs a login: set LOGIN_ISSUER, LOGIN_CLIENT_ID and LOGIN_KEYS_URL instead of LIBRARY_API_TOKEN.`,
    );
  }
  return access;
}
