import type { BigIntStats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  drain,
  ENTRIES_PER_BATCH,
  errorCode,
  limitedFs,
  OPEN_DIRECTORIES,
} from "./walk.ts";

export interface Measurement {
  bytes: number;
  incomplete: boolean;
  identity: { dev: bigint; ino: bigint };
}

/**
 * Allocated size of a file or folder, without following symlinks or entering
 * other volumes. Resolves to undefined if the path is missing or a symlink.
 */
export async function measure(
  path: string,
  opts: { signal?: AbortSignal },
): Promise<Measurement | undefined> {
  const { signal } = opts;
  const fsCall = limitedFs(signal);
  const inspect = (entry: string) =>
    fsCall(() => lstat(entry, { bigint: true }));
  const list = (directory: string) => fsCall(() => readdir(directory));

  let root: BigIntStats;
  let rootNames: string[] = [];
  try {
    root = await inspect(path);
    if (root.isSymbolicLink()) return undefined;
    if (root.isDirectory()) rootNames = await list(path);
  } catch (error) {
    if (isGone(error)) return undefined;
    throw error;
  }

  let bytes = 0;
  let incomplete = false;
  const countedLinks = new Set<bigint>();

  function add(stats: BigIntStats): void {
    if (stats.nlink > 1n && !stats.isDirectory()) {
      if (countedLinks.has(stats.ino)) return;
      countedLinks.add(stats.ino);
    }
    bytes += Number(stats.blocks) * 512;
  }

  /** For failures below the start path, which never fail the whole item. */
  function skip(error: unknown): void {
    signal?.throwIfAborted();
    if (isGone(error)) return;
    if (errorCode(error) === undefined) throw error;
    incomplete = true;
  }

  /** Counts the entries of one directory and returns its subdirectories. */
  async function visit(directory: string, names: string[]): Promise<string[]> {
    const subdirectories: string[] = [];
    for (let i = 0; i < names.length; i += ENTRIES_PER_BATCH) {
      await Promise.all(
        names.slice(i, i + ENTRIES_PER_BATCH).map(async (name) => {
          const entry = join(directory, name);
          try {
            const stats = await inspect(entry);
            if (stats.dev !== root.dev) return;
            add(stats);
            if (stats.isDirectory()) subdirectories.push(entry);
          } catch (error) {
            skip(error);
          }
        }),
      );
    }
    return subdirectories;
  }

  add(root);
  await drain(
    await visit(path, rootNames),
    OPEN_DIRECTORIES,
    async (directory) => {
      let names: string[];
      try {
        names = await list(directory);
      } catch (error) {
        skip(error);
        return [];
      }
      return visit(directory, names);
    },
  );

  return {
    bytes,
    incomplete,
    identity: { dev: root.dev, ino: root.ino },
  };
}

/** Deleted, or replaced by a file, since it was listed. */
function isGone(error: unknown): boolean {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
}
