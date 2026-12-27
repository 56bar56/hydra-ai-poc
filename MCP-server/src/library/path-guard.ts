import { constants, createWriteStream } from 'node:fs';
import { lstat, open, realpath, rm } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LibraryError } from './errors.ts';

const NOT_ALLOWED =
  'This path is outside the allowed folders. Use a full path inside one of the folders in allowedFolders.';

/** Resolves links and returns the real path, or throws if it is not inside an allowed folder. */
export async function resolveAllowedPath(input: string, allowedFolders: string[]): Promise<string> {
  if (allowedFolders.length === 0) {
    throw new LibraryError(
      'NO_ALLOWED_FOLDERS',
      'No folders are allowed yet. Ask the user to add one to allowedFolders in library.config.json and restart the server.',
    );
  }
  if (!isAbsolute(input) || input.includes('\0')) {
    throw new LibraryError(
      'INVALID_INPUT',
      'Give the full path of the file, for example C:\\docs\\plan.pdf.',
    );
  }
  if (process.platform === 'win32') {
    const isNetworkOrDevice = /^[\\/]{2}/.test(input);
    const hasStream = input.replace(/^[a-z]:/i, '').includes(':');
    if (isNetworkOrDevice || hasStream) throw notAllowed();
  }

  const folders: string[] = [];
  for (const folder of allowedFolders) {
    const real = await realpath(folder).catch(() => null);
    if (real) folders.push(real);
  }
  const isAllowed = (path: string) => folders.some((folder) => isInside(folder, path));

  const path = resolve(input);
  const real = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw notAllowed(error);
  });
  if (real === null) {
    // Say "not found" only for places the caller may look at. Otherwise it would reveal what exists.
    if (await nearestFolderIsAllowed(path, isAllowed)) {
      throw new LibraryError(
        'SOURCE_NOT_FOUND',
        `There is no file at "${path}". Check the path and try again.`,
      );
    }
    throw notAllowed();
  }
  if (!isAllowed(real)) throw notAllowed();
  return real;
}

/** Copies an allowed file, checking its type and size on the file that is actually opened. */
export async function copyAllowedFile(realPath: string, target: string, maxBytes: number): Promise<void> {
  const before = await lstat(realPath);
  if (!before.isFile()) {
    throw new LibraryError('INVALID_INPUT', `"${realPath}" is not a file. Give the path of a single file.`);
  }
  const handle = await open(realPath, constants.O_RDONLY);
  try {
    const [opened, now] = await Promise.all([
      handle.stat({ bigint: true }),
      lstat(realPath, { bigint: true }),
    ]);
    const isSameFile = opened.ino === now.ino && opened.dev === now.dev;
    // The path may have been swapped for a link since it was checked.
    if (!isSameFile || !now.isFile() || (await realpath(realPath)) !== realPath) throw notAllowed();
    if (opened.size > BigInt(maxBytes)) throw tooLarge(maxBytes);

    let copied = 0;
    const limit = new Transform({
      transform(data: Buffer, _encoding, done) {
        copied += data.length;
        done(copied > maxBytes ? tooLarge(maxBytes) : null, data);
      },
    });
    await pipeline(
      handle.createReadStream({ autoClose: false }),
      limit,
      createWriteStream(target, { flags: 'wx' }),
    );
  } catch (error) {
    await rm(target, { force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

export function tooLarge(maxBytes: number): LibraryError {
  const limit = Math.round((maxBytes / 1024 / 1024) * 100) / 100;
  return new LibraryError('FILE_TOO_LARGE', `The file is larger than the limit of ${limit} MB.`);
}

function isInside(folder: string, path: string): boolean {
  const rest = relative(folder, path);
  return rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}

async function nearestFolderIsAllowed(path: string, isAllowed: (path: string) => boolean): Promise<boolean> {
  for (let current = path; ; current = dirname(current)) {
    const real = await realpath(current).catch(() => null);
    if (real) return isAllowed(real);
    const isBrokenLink = await lstat(current).then(
      () => true,
      () => false,
    );
    if (isBrokenLink || dirname(current) === current) return false;
  }
}

function notAllowed(cause?: unknown): LibraryError {
  return new LibraryError('PATH_NOT_ALLOWED', NOT_ALLOWED, { cause });
}
