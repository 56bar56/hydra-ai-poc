/** One turn in this many goes to the oldest job, so a long job always moves on. */
const OLDEST_EVERY = 4;

export interface Place {
  /** Jobs that were added earlier have a lower number. */
  order: number;
  /** How much work the job still has. Any unit, as long as all jobs in one queue use the same. */
  size: number;
}

interface Waiter extends Place {
  start: () => void;
}

/**
 * Shares a slow resource between jobs that take many short turns. The smallest job goes first,
 * and regularly the oldest one does.
 */
export class TurnQueue {
  readonly #slots: number;
  readonly #mayStart: () => boolean;
  readonly #waiting = new Set<Waiter>();
  #running = 0;
  #turns = 0;

  /** While `mayStart` returns false, no new turn starts. Call `wake` when that may have changed. */
  constructor(slots: number, mayStart: () => boolean = () => true) {
    this.#slots = slots;
    this.#mayStart = mayStart;
  }

  /** Runs the task when it is this job's turn. An abort ends the wait at once. */
  async run<T>(place: Place, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        this.#waiting.delete(waiter);
        reject(signal.reason);
      };
      const start = () => {
        signal.removeEventListener('abort', abort);
        resolve();
      };
      const waiter = { ...place, start };
      signal.addEventListener('abort', abort, { once: true });
      this.#waiting.add(waiter);
      this.wake();
    });
    try {
      return await task();
    } finally {
      this.#running--;
      this.wake();
    }
  }

  wake(): void {
    // Wait a moment, so the job that just had a turn can ask for its next one and be compared too.
    setImmediate(() => {
      while (this.#waiting.size > 0 && this.#running < this.#slots && this.#mayStart()) {
        const next = this.#choose();
        this.#waiting.delete(next);
        this.#running++;
        next.start();
      }
    });
  }

  #choose(): Waiter {
    const oldestFirst = this.#turns++ % OLDEST_EVERY === 0;
    return [...this.#waiting].reduce((best, waiter) => {
      const bySize = oldestFirst ? 0 : waiter.size - best.size;
      return (bySize || waiter.order - best.order) < 0 ? waiter : best;
    });
  }
}
