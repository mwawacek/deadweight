import type { BigIntStats, Dirent } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import {
  drain,
  ENTRIES_PER_BATCH,
  errorCode,
  limitedFs,
  OPEN_DIRECTORIES,
} from "./walk.ts";

const MODULES_DEPTH = 6;

/** node_modules folders to check for age; nested ones are not listed. */
export async function findNodeModules(
  home: string,
  signal: AbortSignal | undefined,
): Promise<{ folders: string[]; unreadable: string[] }> {
  const folders: string[] = [];
  const unreadable = await searchHome(home, signal, {
    maxDepth: MODULES_DEPTH,
    wants: (entry) => entry.isDirectory(),
    take(path, stats) {
      if (!stats.isDirectory() || basename(path) !== "node_modules") {
        return true;
      }
      folders.push(path);
      return false;
    },
  });
  return { folders, unreadable };
}

export interface LargeFile {
  path: string;
  bytes: number;
  identity: { dev: bigint; ino: bigint };
}

/** Files occupying more than `minBytes` on disk, outside node_modules. */
export async function findLargeFiles(
  home: string,
  minBytes: number,
  signal: AbortSignal | undefined,
): Promise<{ files: LargeFile[]; unreadable: string[] }> {
  const files: LargeFile[] = [];
  const unreadable = await searchHome(home, signal, {
    maxDepth: Number.POSITIVE_INFINITY,
    wants: (entry) =>
      entry.isFile() || (entry.isDirectory() && entry.name !== "node_modules"),
    take(path, stats) {
      const bytes = Number(stats.blocks) * 512;
      if (stats.isFile() && bytes > minBytes) {
        const identity = { dev: stats.dev, ino: stats.ino };
        files.push({ path, bytes, identity });
      }
      return true;
    },
  });
  return { files, unreadable };
}

interface SearchRules {
  /** Entries more than this many levels below home are not looked at. */
  maxDepth: number;
  /** Decides by name and type, before the entry costs an lstat. */
  wants(entry: Dirent): boolean;
  /** Takes note of an entry and returns whether to look inside it. */
  take(path: string, stats: BigIntStats): boolean;
}

/**
 * Walks the home folder for the searches that cover all of it. Resolves to the
 * folders that could not be read; an unreadable home folder rejects.
 */
async function searchHome(
  home: string,
  signal: AbortSignal | undefined,
  rules: SearchRules,
): Promise<string[]> {
  const fsCall = limitedFs(signal);
  const inspect = (path: string) => fsCall(() => lstat(path, { bigint: true }));
  const unreadable = new Set<string>();

  let root: BigIntStats;
  try {
    root = await inspect(home);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
  if (!root.isDirectory()) return [];

  function skip(directory: string, error: unknown): void {
    signal?.throwIfAborted();
    const code = errorCode(error);
    if (code === undefined) throw error;
    // Gone, or replaced by a file, since it was listed.
    if (code !== "ENOENT" && code !== "ENOTDIR") unreadable.add(directory);
  }

  async function visit(directory: string): Promise<string[]> {
    const atHome = directory === home;
    const depth = atHome ? 1 : relative(home, directory).split(sep).length + 1;
    let entries: Dirent[];
    try {
      entries = await fsCall(() => readdir(directory, { withFileTypes: true }));
    } catch (error) {
      if (atHome) throw error;
      skip(directory, error);
      return [];
    }
    const wanted = entries.filter(
      (entry) => !isExcluded(entry.name, atHome) && rules.wants(entry),
    );
    const subdirectories: string[] = [];
    for (let i = 0; i < wanted.length; i += ENTRIES_PER_BATCH) {
      await Promise.all(
        wanted.slice(i, i + ENTRIES_PER_BATCH).map(async ({ name }) => {
          const path = join(directory, name);
          try {
            const stats = await inspect(path);
            if (stats.dev !== root.dev || stats.isSymbolicLink()) return;
            const enter = rules.take(path, stats);
            if (enter && stats.isDirectory() && depth < rules.maxDepth) {
              subdirectories.push(path);
            }
          } catch (error) {
            skip(directory, error);
          }
        }),
      );
    }
    return subdirectories;
  }

  await drain([home], OPEN_DIRECTORIES, visit);
  signal?.throwIfAborted();
  return [...unreadable];
}

/** What neither search looks at: system data, hidden entries and packages. */
function isExcluded(name: string, atHome: boolean): boolean {
  return (
    name.startsWith(".") ||
    name.endsWith(".app") ||
    name.endsWith(".photoslibrary") ||
    (atHome && name === "Library")
  );
}
