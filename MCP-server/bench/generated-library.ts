import { CHUNK_SIZE } from '../src/library/chunker.ts';
import { toSearchText } from '../src/library/clean-text.ts';
import type { Chunk, FileContent, FileRecord } from '../src/library/types.ts';

/** Change this with every change to the generated data, because older results then measured other data. */
export const DATA_VERSION = 1;
export const EMBEDDING_MODEL = 'generated';

/** Chunks per document. They repeat, so every multiple of their sum is a size that can be made. */
const DOCUMENT_SIZES = [20, 130, 50, 500, 300];
export const SIZE_STEP = DOCUMENT_SIZES.reduce((sum, size) => sum + size, 0);

const DIMENSIONS = 1024;
const TOPICS = 200;
const VOCABULARY_SIZE = 20_000;
const HEBREW_LETTERS = 'אבגדהוזחטיכלמנסעפצקרשת';
const HEBREW_PREFIXES = 'והבל';
const CONSONANTS = 'bcdfghklmnprstvw';
const VOWELS = 'aeiou';
const TWO_LETTER_WORDS = ['HR', 'QA', 'VP', 'EU', 'PR', 'דף', 'צו', 'חג', 'קו', 'גן'];
const QUESTION_COUNT = 20;
/** The most common words say little, and the rarest are in no document of a small library. */
const QUESTION_WORDS = { from: 20, to: 5000 };

type Language = 'hebrew' | 'english';
/** Gives a number from 0 up to 1. */
type Random = () => number;

/** Refuses a number of chunks that whole documents cannot make. */
export function checkSize(chunkCount: number): void {
  if (chunkCount % SIZE_STEP !== 0) {
    throw new Error(`${chunkCount} chunks is not a multiple of ${SIZE_STEP}.`);
  }
}

export interface GeneratedDocument {
  file: FileRecord;
  content: FileContent;
}
export interface Question {
  text: string;
  embedding: number[];
}

/**
 * Makes the documents of a library of `chunkCount` chunks, without those in its first `after` chunks.
 * Everything follows from fixed seeds, so it is the same on every run and computer.
 */
export function* makeDocuments(chunkCount: number, after = 0): Generator<GeneratedDocument> {
  [chunkCount, after].forEach(checkSize);
  const start = (after / SIZE_STEP) * DOCUMENT_SIZES.length;
  const end = (chunkCount / SIZE_STEP) * DOCUMENT_SIZES.length;
  for (let index = start; index < end; index++) yield makeDocument(index);
}

export function makeQuestions(): { ordinary: Question[]; twoLetters: Question[] } {
  const random = seeded('questions', 0);
  const ask = (text: string) => ({ text, embedding: makeVector(pick(topics, random), random) });
  const ordinary = Array.from({ length: QUESTION_COUNT }, (_, i) => {
    const words = Array.from({ length: 2 + (i % 4) }, (_, position) => {
      // Every third question mixes the languages.
      const isHebrew = i % 3 === 2 ? position % 2 === 0 : i % 3 === 0;
      const { from, to } = QUESTION_WORDS;
      return vocabulary[isHebrew ? 'hebrew' : 'english'][from + Math.floor(random() * (to - from))]!;
    });
    return ask(words.join(' '));
  });
  return { ordinary, twoLetters: TWO_LETTER_WORDS.map(ask) };
}

function makeDocument(index: number): GeneratedDocument {
  const random = seeded('document', index);
  const id = `document-${index}`;
  const topic = pick(topics, random);
  const main: Language = index % 2 === 0 ? 'hebrew' : 'english';
  const other: Language = main === 'hebrew' ? 'english' : 'hebrew';

  const chunks = Array.from(
    { length: DOCUMENT_SIZES[index % DOCUMENT_SIZES.length]! },
    (_, position): Chunk => {
      const text = makeText(random() < 0.1 ? other : main, random);
      return {
        id: `${id}-${position}`,
        fileId: id,
        position,
        text,
        searchText: toSearchText(text),
        location: { kind: 'page', page: position + 1 },
        embedding: makeVector(topic, random),
      };
    },
  );
  const date = '2026-01-01T00:00:00.000Z';
  const file: FileRecord = {
    id,
    name: `${id}.pdf`,
    type: 'pdf',
    origin: 'upload',
    sourcePath: null,
    sizeBytes: 1_000_000,
    sha256: id,
    status: 'ready',
    progress: null,
    error: null,
    warnings: [],
    version: 1,
    versionCreatedAt: date,
    replacement: null,
    createdAt: date,
    updatedAt: date,
  };
  // Search does not read sections, so they are left out.
  return { file, content: { sections: [], chunks, embeddingModel: EMBEDDING_MODEL } };
}

function makeText(language: Language, random: Random): string {
  let text = '';
  for (let wordCount = 1; ; wordCount++) {
    const next = makeWord(language, random) + (wordCount % 12 === 0 ? '. ' : ' ');
    if (text.length + next.length > CHUNK_SIZE) return text.trimEnd();
    text += next;
  }
}

function makeWord(language: Language, random: Random): string {
  if (random() < 0.005) return pick(TWO_LETTER_WORDS, random);
  // As in real text, a word's place in the vocabulary decides how common it is (Zipf's law).
  const rank = Math.floor(VOCABULARY_SIZE ** random()) - 1;
  const word = vocabulary[language][rank]!;
  return language === 'hebrew' && random() < 0.3 ? pick([...HEBREW_PREFIXES], random) + word : word;
}

function makeVocabulary(language: Language): string[] {
  const random = seeded(language, 0);
  const words = new Set<string>();
  while (words.size < VOCABULARY_SIZE) {
    if (language === 'hebrew') {
      const length = 3 + Math.floor(random() * 4);
      words.add(Array.from({ length }, () => pick([...HEBREW_LETTERS], random)).join(''));
    } else {
      const syllables = 2 + Math.floor(random() * 3);
      words.add(
        Array.from(
          { length: syllables },
          () => pick([...CONSONANTS], random) + pick([...VOWELS], random),
        ).join(''),
      );
    }
  }
  return [...words];
}

/** Vectors about one topic are near each other, as with a real model. */
function makeVector(topic: number[], random: Random): number[] {
  return topic.map((value) => round(value + bell(random)));
}

/** Near a normal distribution. It uses no `Math.log` or `Math.cos`, which can differ between computers. */
function bell(random: Random): number {
  return random() + random() + random() + random() - 2;
}

/** The precision that a vector in PostgreSQL keeps, or less. */
function round(value: number): number {
  return Math.round(value * 1e5) / 1e5;
}

function pick<T>(items: readonly T[], random: Random): T {
  return items[Math.floor(random() * items.length)]!;
}

/** The generator "mulberry32". Each name and index gives its own fixed series. */
function seeded(name: string, index: number): Random {
  let state = 2166136261;
  for (const character of `${name}:${index}`) state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const vocabulary = { hebrew: makeVocabulary('hebrew'), english: makeVocabulary('english') };
const topics = Array.from({ length: TOPICS }, (_, i) => {
  const random = seeded('topic', i);
  return Array.from({ length: DIMENSIONS }, () => bell(random));
});
