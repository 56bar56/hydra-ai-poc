export type Location =
  /** `headings` is set for Markdown, for text below a heading. */
  | { kind: 'lines'; from: number; to: number; headings?: string[] }
  | { kind: 'page'; page: number }
  | { kind: 'slide'; slide: number }
  | { kind: 'sheet'; sheet: string; fromRow: number; toRow: number }
  | { kind: 'section'; headings: string[]; fromParagraph: number; toParagraph: number };

export const FILE_TYPES = ['text', 'markdown', 'code', 'pdf', 'docx', 'xlsx', 'pptx'] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const STAGES = ['extracting', 'chunking', 'embedding'] as const;
export interface Progress {
  stage: (typeof STAGES)[number];
  percent: number;
}

export const FILE_STATUSES = ['processing', 'ready', 'failed'] as const;

/** A new version of a ready file. Until it is ready, the old version stays in use. */
export interface Replacement {
  /** The name of the new file. */
  name: string;
  status: 'processing' | 'failed';
  error: { code: string; message: string } | null;
}

export interface CollectionRecord {
  /** UUID */
  id: string;
  /** Unique, ignoring upper and lower case. */
  name: string;
  description: string;
  fileIds: string[];
  /** ISO 8601, UTC */
  createdAt: string;
}

export interface FileRecord {
  /** UUID */
  id: string;
  name: string;
  type: FileType;
  origin: 'path' | 'upload' | 'saved_text';
  /** Real path of the original, only for origin 'path'. */
  sourcePath: string | null;
  sizeBytes: number;
  /** Not unique: two files may have the same content. */
  sha256: string;
  status: (typeof FILE_STATUSES)[number];
  progress: Progress | null;
  error: { code: string; message: string } | null;
  /** Things the user should know, such as a guessed text encoding. */
  warnings: string[];
  /** The version in use, from 1. */
  version: number;
  /** When the version in use was added. ISO 8601, UTC */
  versionCreatedAt: string;
  replacement: Replacement | null;
  /** When the first version was added. ISO 8601, UTC */
  createdAt: string;
  updatedAt: string;
}

export interface Section {
  text: string;
  location: Location;
}

export interface Chunk {
  id: string;
  fileId: string;
  /** Order in the file, from 0. */
  position: number;
  /** Original text, shown in results. */
  text: string;
  /** Cleaned text, used for word search. */
  searchText: string;
  location: Location;
  embedding: number[];
}

export interface FileContent {
  /** The full text in order, without overlap. */
  sections: Section[];
  chunks: Chunk[];
  embeddingModel: string;
}

export interface ChunkHit {
  chunk: Omit<Chunk, 'embedding'>;
  fileName: string;
}
