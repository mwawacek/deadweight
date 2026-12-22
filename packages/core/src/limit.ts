export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

/** Runs at most `max` tasks at once; the rest wait in the order they arrived. */
export function createLimiter(max: number): Limiter {
  let free = max;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      // A finished task hands its slot straight to the next one in line.
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/**
 * Shared by everything that reads the file system. A task must not wait for
 * another limited task, or the two can block each other for good.
 */
export const limitFs = createLimiter(32);
