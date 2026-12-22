import { limitFs } from "./limit.ts";

/** Per call. Both bound how many promises a huge tree creates at once. */
export const OPEN_DIRECTORIES = 32;
export const ENTRIES_PER_BATCH = 32;

/**
 * Runs file system calls under the shared cap. After an abort none starts, and
 * one still running rejects with the reason of the abort, whatever its outcome.
 */
export function limitedFs(signal: AbortSignal | undefined) {
  return <T>(call: () => Promise<T>): Promise<T> =>
    limitFs(async () => {
      signal?.throwIfAborted();
      try {
        return await call();
      } finally {
        signal?.throwIfAborted();
      }
    });
}

/**
 * Works through a growing tree, at most `width` directories at a time. Depth
 * first, so the list of directories still to visit stays short.
 */
export function drain(
  initial: string[],
  width: number,
  visit: (directory: string) => Promise<string[]>,
): Promise<void> {
  const pending = [...initial];
  let active = 0;
  let failed = false;
  return new Promise((resolve, reject) => {
    function fill(): void {
      while (!failed && active < width) {
        const directory = pending.pop();
        if (directory === undefined) break;
        active++;
        visit(directory).then(
          (found) => {
            active--;
            // Not push(...found): a huge folder would overflow the stack.
            for (const next of found) pending.push(next);
            fill();
          },
          (error: unknown) => {
            failed = true;
            reject(error);
          },
        );
      }
      if (active === 0 && pending.length === 0) resolve();
    }
    fill();
  });
}

export function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}
