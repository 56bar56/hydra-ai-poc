import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { SaxesParser } from 'saxes';
import { openPromise, type Entry, type ZipFile } from 'yauzl';
import { LibraryError } from '../errors.ts';

const MAX_UNPACKED_BYTES = 500 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const MAX_SINGLE_PART_BYTES = 50 * 1024 * 1024;

export type Attributes = Record<string, string>;
export interface XmlHandler {
  open?(name: string, attributes: Attributes): void;
  close?(name: string): void;
  text?(text: string): void;
}

export interface Relation {
  type: string;
  target: string;
}

/** Reads the XML parts inside a Word, Excel or PowerPoint file. */
export class OfficePackage {
  readonly #zip: ZipFile;
  readonly #entries: Map<string, Entry>;

  private constructor(zip: ZipFile, entries: Map<string, Entry>) {
    this.#zip = zip;
    this.#entries = entries;
  }

  static async open(path: string): Promise<OfficePackage> {
    await checkOldFormat(path);
    // yauzl stops with an error if an entry unpacks to more than the size it declares.
    const zip = await openPromise(path, { autoClose: false, lazyEntries: true, validateEntrySizes: true });
    const entries = new Map<string, Entry>();
    let unpacked = 0;
    for await (const entry of zip.eachEntry()) {
      unpacked += entry.uncompressedSize;
      if (unpacked > MAX_UNPACKED_BYTES || entries.size >= MAX_ENTRIES) {
        zip.close();
        throw new LibraryError(
          'EXTRACTION_FAILED',
          'This file unpacks to more than 500 MB, so it was not read. Split it into smaller files.',
        );
      }
      entries.set(entry.fileName, entry);
    }
    return new OfficePackage(zip, entries);
  }

  close(): void {
    this.#zip.close();
  }

  has(part: string): boolean {
    return this.#entries.has(part);
  }

  entrySize(part: string): number | undefined {
    return this.#entries.get(part)?.uncompressedSize;
  }

  async readBytes(part: string): Promise<Buffer> {
    const entry = this.#entries.get(part);
    if (!entry) throw new Error(`Missing part ${part}`);
    if (entry.uncompressedSize > MAX_SINGLE_PART_BYTES) {
      throw new Error(`Part ${part} is too large`);
    }
    const stream = await this.#zip.openReadStreamPromise(entry);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const data of stream) {
      const chunk = data as Buffer;
      total += chunk.length;
      if (total > MAX_SINGLE_PART_BYTES) throw new Error(`Part ${part} is too large`);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  }

  /** The same for parts with the same content. Some programs save a logo again for each slide. */
  contentKey(part: string): string {
    const entry = this.#entries.get(part);
    return entry ? `${entry.crc32} ${entry.uncompressedSize}` : part;
  }

  /** Streams one part through the handler. Names have no namespace prefix ("w:p" arrives as "p"). */
  async read(part: string, handler: XmlHandler): Promise<void> {
    const entry = this.#entries.get(part);
    if (!entry) throw new Error(`Missing part ${part}`);
    const parser = new SaxesParser();
    let skipping = 0;
    parser.on('error', (error) => {
      throw error;
    });
    parser.on('opentag', (tag) => {
      const name = localName(tag.name);
      // Fallback repeats the same text for old versions of Office.
      if (skipping > 0 || name === 'Fallback') {
        skipping++;
        return;
      }
      const attributes: Attributes = {};
      for (const [key, value] of Object.entries(tag.attributes as Attributes))
        attributes[localName(key)] = value;
      // "id" and "r:id" are different things on the same element.
      const relation = (tag.attributes as Attributes)['r:id'];
      if (relation) attributes.relation = relation;
      handler.open?.(name, attributes);
    });
    parser.on('closetag', (tag) => {
      if (skipping > 0) skipping--;
      else handler.close?.(localName(tag.name));
    });
    parser.on('text', (text) => {
      if (skipping === 0) handler.text?.(text);
    });
    const stream = await this.#zip.openReadStreamPromise(entry);
    const decoder = new TextDecoder();
    for await (const data of stream) parser.write(decoder.decode(data as Buffer, { stream: true }));
    parser.write(decoder.decode()).close();
  }

  /** Links from one part to others, by ID. */
  async relations(part: string): Promise<Map<string, Relation>> {
    const folder = posix.dirname(part);
    const file = posix.join(folder, '_rels', `${posix.basename(part)}.rels`);
    const relations = new Map<string, Relation>();
    if (!this.has(file)) return relations;
    await this.read(file, {
      open(name, attributes) {
        if (name !== 'Relationship' || attributes.TargetMode === 'External') return;
        const target = attributes.Target ?? '';
        relations.set(attributes.Id ?? '', {
          type: (attributes.Type ?? '').split('/').at(-1)!,
          target: target.startsWith('/') ? target.slice(1) : posix.join(folder, target),
        });
      },
    });
    return relations;
  }

  /** The main part of the document, which is not always at the usual place. */
  async mainPart(expected: string): Promise<string> {
    if (this.has(expected)) return expected;
    for (const relation of (await this.relations('')).values()) {
      if (relation.type === 'officeDocument' && this.has(relation.target)) return relation.target;
    }
    throw new Error(`Missing part ${expected}`);
  }
}

/** Office wraps files that have a password in its old, pre-2007 format. */
async function checkOldFormat(path: string): Promise<void> {
  const data = await readFile(path);
  if (!data.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) return;
  if (data.includes(Buffer.from('EncryptedPackage', 'utf16le'))) {
    throw new LibraryError(
      'PASSWORD_PROTECTED',
      'This file is password-protected. Remove the password, then add it again.',
    );
  }
  throw new LibraryError(
    'EXTRACTION_FAILED',
    'This file is in an old Office format. Save it as .docx, .xlsx or .pptx, then add it again.',
  );
}

function localName(name: string): string {
  return name.slice(name.indexOf(':') + 1);
}
