import { lstat, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  drain,
  ENTRIES_PER_BATCH,
  errorCode,
  limitedFs,
  OPEN_DIRECTORIES,
} from "./walk.ts";

const DAY_MS = 86_400_000;
const PROJECT_DAYS = 30;
const DOWNLOAD_DAYS = 90;

/** All that says whether a node_modules in the home folder is still in use. */
const MANIFESTS = [
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
];

/**
 * Whether neither node_modules nor anything in the project around it changed
 * within 30 days. False whenever that cannot be fully checked.
 */
export function isStaleProject(
  nodeModules: string,
  home: string,
  now: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return check(now - PROJECT_DAYS * DAY_MS, signal, async (age) => {
    const project = dirname(nodeModules);
    const own = await age.inspect(nodeModules);
    const root = await age.inspect(project);
    if (!own.isDirectory() || !root.isDirectory()) return false;
    if (own.dev !== root.dev || !age.isOld(own.mtimeNs)) return false;

    // The home folder as a whole is no project; only its manifests count.
    const old =
      resolve(project) === resolve(home)
        ? await age.areOld(project, MANIFESTS, root.dev)
        : // The project folder's own time is left out: tools like Finder touch it.
          await age.isTreeOld(project, root.dev, "node_modules");
    return (
      old &&
      (await age.isSameDirectory(project, root)) &&
      (await age.isSameDirectory(nodeModules, own))
    );
  });
}

/**
 * Whether a download was neither added nor changed within 90 days. False
 * whenever that cannot be fully checked.
 */
export function isStaleDownload(
  path: string,
  now: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return check(now - DOWNLOAD_DAYS * DAY_MS, signal, async (age) => {
    const own = await age.inspect(path);
    if (own.isSymbolicLink()) return false;
    // ctime too: a fresh download can carry an old mtime from its source.
    if (!age.isOld(own.mtimeNs) || !age.isOld(own.ctimeNs)) return false;
    // A mounted volume is consistent in itself; only its parent gives it away.
    if ((await age.inspect(dirname(path))).dev !== own.dev) return false;
    if (!own.isDirectory()) return true;
    return (
      (await age.isTreeOld(path, own.dev)) &&
      (await age.isSameDirectory(path, own))
    );
  });
}

async function check(
  cutoffMs: number,
  signal: AbortSignal | undefined,
  verdict: (age: AgeCheck) => Promise<boolean>,
): Promise<boolean> {
  let stale: boolean;
  try {
    stale = await verdict(ageCheck(cutoffMs, signal));
  } catch (error) {
    signal?.throwIfAborted();
    if (errorCode(error) === undefined) throw error;
    // Missing or unreadable: not checked, so not offered.
    stale = false;
  }
  signal?.throwIfAborted();
  return stale;
}

type AgeCheck = ReturnType<typeof ageCheck>;

function ageCheck(cutoffMs: number, signal: AbortSignal | undefined) {
  const fsCall = limitedFs(signal);
  // Rounded down, so a fraction of a millisecond never makes anything older.
  const cutoffNs = BigInt(Math.floor(cutoffMs)) * 1_000_000n;
  const isOld = (timeNs: bigint) => timeNs < cutoffNs;
  const inspect = (path: string) => fsCall(() => lstat(path, { bigint: true }));

  /**
   * Whether every named entry is old and on the volume `dev`. Entries gone by
   * now are ignored. Directories among them are added to `subdirectories`.
   */
  async function areOld(
    directory: string,
    names: string[],
    dev: bigint,
    subdirectories: string[] = [],
  ): Promise<boolean> {
    let old = true;
    for (let i = 0; old && i < names.length; i += ENTRIES_PER_BATCH) {
      await Promise.all(
        names.slice(i, i + ENTRIES_PER_BATCH).map(async (name) => {
          const entry = join(directory, name);
          try {
            const stats = await inspect(entry);
            // Finder rewrites .DS_Store just by showing a folder.
            if (name === ".DS_Store" && !stats.isDirectory()) return;
            if (stats.dev !== dev || !isOld(stats.mtimeNs)) old = false;
            else if (stats.isDirectory()) subdirectories.push(entry);
          } catch (error) {
            if (errorCode(error) !== "ENOENT") throw error;
          }
        }),
      );
    }
    return old;
  }

  /** Like `areOld` for everything below `root`, stopping at the first miss. */
  async function isTreeOld(
    root: string,
    dev: bigint,
    skippedName?: string,
  ): Promise<boolean> {
    let old = true;
    async function visit(directory: string): Promise<string[]> {
      if (!old) return [];
      let names: string[];
      try {
        names = await fsCall(() => readdir(directory));
      } catch (error) {
        // The root vanishing is a failed check, not a deleted entry.
        if (directory !== root && errorCode(error) === "ENOENT") return [];
        throw error;
      }
      const subdirectories: string[] = [];
      const wanted = names.filter((name) => name !== skippedName);
      if (!(await areOld(directory, wanted, dev, subdirectories))) old = false;
      return old ? subdirectories : [];
    }
    await drain([root], OPEN_DIRECTORIES, visit);
    return old;
  }

  /**
   * Whether `path` still is the directory seen before. Had it vanished during a
   * walk, every entry would have been ignored as deleted.
   */
  async function isSameDirectory(
    path: string,
    before: { dev: bigint; ino: bigint },
  ): Promise<boolean> {
    const now = await inspect(path);
    return (
      now.isDirectory() && now.dev === before.dev && now.ino === before.ino
    );
  }

  return { isOld, inspect, areOld, isTreeOld, isSameDirectory };
}
