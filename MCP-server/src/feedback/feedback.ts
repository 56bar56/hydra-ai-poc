// Kept apart from the library, because ratings are about answers and not about files.

export const REASONS = ['incorrect', 'wrong_source', 'incomplete', 'other'] as const;

/** What a user thinks of an answer, with everything needed to look into it later. */
export interface Feedback {
  /** UUID, made by the UI. One for each answer. */
  id: string;
  rating: 'up' | 'down';
  /** Only for "down". */
  reason: (typeof REASONS)[number] | null;
  comment: string;
  question: string;
  answer: string;
  /** Names are copies, so they stay when a document is deleted. */
  sources: { documentId: string; documentName: string; location: { kind: SourceKind; value: string } }[];
  /** The model's label, or null when it is not known. */
  model: string | null;
  /** When it was last saved. ISO 8601, UTC */
  savedAt: string;
}

export const SOURCE_KINDS = ['page', 'slide', 'sheet', 'section', 'lines'] as const;
type SourceKind = (typeof SOURCE_KINDS)[number];

/** Dependency injection needs a value, and an interface is not one. */
export const FEEDBACK_STORE = Symbol('FEEDBACK_STORE');

export interface FeedbackStore {
  /** Adds the feedback, or replaces the one with the same ID. */
  save(feedback: Feedback): Promise<void>;
  /** Last saved first. */
  list(): Promise<Feedback[]>;
  /** Returns false if there was no such feedback. */
  delete(id: string): Promise<boolean>;
}

/** Keeps feedback in memory. It is lost on a restart, so a database must replace this. */
export class MemoryFeedbackStore implements FeedbackStore {
  /** Last saved at the end. */
  readonly #items = new Map<string, Feedback>();

  async save(feedback: Feedback): Promise<void> {
    this.#items.delete(feedback.id);
    this.#items.set(feedback.id, structuredClone(feedback));
  }

  async list(): Promise<Feedback[]> {
    return structuredClone([...this.#items.values()].reverse());
  }

  async delete(id: string): Promise<boolean> {
    return this.#items.delete(id);
  }
}
