import { randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isStaleDownload, isStaleProject } from "./age.ts";
import { findLargeFiles, findNodeModules } from "./home-search.ts";
import { type Measurement, measure } from "./measure.ts";
import { byBytesThenPath } from "./reconcile.ts";
import {
  type CategoryId,
  type CategoryResult,
  LARGE_FILE_BYTES,
  MIN_ITEM_BYTES,
  type ScanItem,
} from "./types.ts";
import { drain, errorCode, limitedFs } from "./walk.ts";

/** Folders measured at once per category; each walk is parallel in itself. */
const MEASURED_AT_ONCE = 4;

export interface CollectContext {
  home: string;
  now: number;
  signal?: AbortSignal;
  /** Only tests lower this, so they need not write hundreds of megabytes. */
  largeFileBytes?: number;
}

type Location = {
  /** Relative to the home folder. */
  path: string;
} & (
  | {
      /** The folder is one item itself. */
      offers: "itself";
      preselected: boolean;
    }
  | {
      /** Each entry of the folder is an item. */
      offers: "children";
      /** How many of them are kept, the largest first. */
      limit: number;
      preselects(name: string): boolean;
    }
);

const all = () => true;
const none = () => false;
const unlimited = Number.POSITIVE_INFINITY;

const itself = (path: string, preselected: boolean): Location => ({
  path,
  offers: "itself",
  preselected,
});
const children = (
  path: string,
  limit: number,
  preselects: (name: string) => boolean,
): Location => ({ path, offers: "children", limit, preselects });

/**
 * These keep more than a cache here: JetBrains and Android Studio (in Google)
 * their Local History, Poetry its virtual environments.
 */
const MORE_THAN_CACHES = new Set(["jetbrains", "google", "pypoetry"]);

function isPlainCache(name: string): boolean {
  const lower = name.toLowerCase();
  return !lower.startsWith("com.apple.") && !MORE_THAN_CACHES.has(lower);
}

type ListedCategory = Exclude<CategoryId, "modules" | "large">;

const LOCATIONS: Record<ListedCategory, Location[]> = {
  caches: [children("Library/Caches", 40, isPlainCache)],
  logs: [children("Library/Logs", 25, all)],
  xcode: [
    children("Library/Developer/Xcode/DerivedData", 30, all),
    // Only comes back when a device with that version is connected.
    children("Library/Developer/Xcode/iOS DeviceSupport", 20, none),
    itself("Library/Developer/CoreSimulator/Caches", true),
  ],
  dev: [
    itself(".npm/_cacache", true),
    // Its `links` folder can hold globally installed tools.
    itself("Library/pnpm/store", false),
    itself(".yarn/cache", true),
    itself(".yarn/berry/cache", true),
    itself(".bun/install/cache", true),
    itself(".gradle/caches", true),
    itself(".cocoapods/repos", true),
    children(".cache", unlimited, none),
  ],
  // Can overlap with the searches, so `reconcile` applies the limit.
  downloads: [children("Downloads", unlimited, none)],
};

/**
 * The home folder above `root` if that is one of the fixed folders of this
 * category that are offered as a whole. Everywhere else only what lies inside
 * the root is an item.
 */
export function homeOfFixedFolder(
  categoryId: CategoryId,
  root: string,
): string | undefined {
  if (categoryId === "modules" || categoryId === "large") return undefined;
  const location = LOCATIONS[categoryId].find(
    ({ path, offers }) => offers === "itself" && root.endsWith(`/${path}`),
  );
  return location && root.slice(0, -location.path.length);
}

interface Found {
  items: ScanItem[];
  unreadable: string[];
}

type Candidate = Pick<ScanItem, "categoryId" | "path" | "root" | "preselected">;

/**
 * The items of one category, largest first. Those that can overlap with other
 * categories are not capped yet.
 */
export async function collect(
  categoryId: CategoryId,
  ctx: CollectContext,
): Promise<CategoryResult> {
  ctx.signal?.throwIfAborted();
  const result =
    categoryId === "modules" || categoryId === "large"
      ? await search(categoryId, ctx)
      : await list(categoryId, ctx);
  ctx.signal?.throwIfAborted();
  return result;
}

function done(categoryId: CategoryId, found: Found): CategoryResult {
  return {
    status: "done",
    categoryId,
    items: found.items.sort(byBytesThenPath),
    unreadable: found.unreadable.sort(),
  };
}

function failed(
  categoryId: CategoryId,
  path: string,
  error: unknown,
): CategoryResult {
  const code = errorCode(error);
  if (code === undefined) throw error;
  const denied = code === "EACCES" || code === "EPERM";
  return {
    status: "failed",
    categoryId,
    code: denied ? "access-denied" : "unknown",
    path,
  };
}

/** Adds the measured item, unless it is too small to be worth showing. */
function add(
  found: Found,
  candidate: Candidate,
  size: Pick<Measurement, "bytes" | "incomplete" | "identity">,
): void {
  const { bytes, incomplete, identity } = size;
  if (bytes >= MIN_ITEM_BYTES) {
    found.items.push({
      id: randomUUID(),
      ...candidate,
      bytes,
      incomplete,
      identity,
    });
  } else if (incomplete) {
    // Too little could be read to offer it, but it must not just vanish.
    found.unreadable.push(candidate.path);
  }
}

async function addMeasured(
  found: Found,
  candidate: Candidate,
  signal: AbortSignal | undefined,
): Promise<void> {
  const size = await measure(candidate.path, signal ? { signal } : {});
  if (size) add(found, candidate, size);
}

/** For errors that concern one entry, which never fail the category. */
function skip(
  found: Found,
  path: string,
  error: unknown,
  signal: AbortSignal | undefined,
): void {
  signal?.throwIfAborted();
  const code = errorCode(error);
  if (code === undefined) throw error;
  if (code !== "ENOENT" && code !== "ENOTDIR") found.unreadable.push(path);
}

async function list(
  categoryId: ListedCategory,
  ctx: CollectContext,
): Promise<CategoryResult> {
  const fsCall = limitedFs(ctx.signal);
  const inspect = (path: string) => fsCall(() => lstat(path, { bigint: true }));
  const found: Found = { items: [], unreadable: [] };
  const locked: { path: string; error: unknown }[] = [];
  let read = 0;

  let home: BigIntStats;
  try {
    home = await inspect(ctx.home);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return done(categoryId, found);
    return failed(categoryId, ctx.home, error);
  }

  /**
   * The stats of a folder below home, or undefined if it is missing or only
   * reached through a link or on another volume.
   */
  async function locate(path: string): Promise<BigIntStats | undefined> {
    let current = ctx.home;
    let stats: BigIntStats | undefined;
    for (const segment of path.split("/")) {
      current = join(current, segment);
      try {
        stats = await inspect(current);
      } catch (error) {
        const code = errorCode(error);
        if (code === "ENOENT" || code === "ENOTDIR") return undefined;
        throw error;
      }
      if (!stats.isDirectory() || stats.dev !== home.dev) return undefined;
    }
    return stats;
  }

  async function addChild(into: Found, candidate: Candidate): Promise<void> {
    const { path } = candidate;
    try {
      const stats = await inspect(path);
      if (stats.isSymbolicLink() || stats.dev !== home.dev) return;
      if (
        categoryId === "downloads" &&
        !(await isStaleDownload(path, ctx.now, ctx.signal))
      ) {
        return;
      }
      await addMeasured(into, candidate, ctx.signal);
    } catch (error) {
      skip(into, path, error, ctx.signal);
    }
  }

  for (const location of LOCATIONS[categoryId]) {
    const root = join(ctx.home, location.path);
    try {
      if (!(await locate(location.path))) continue;
      if (location.offers === "itself") {
        const { preselected } = location;
        await addMeasured(
          found,
          { categoryId, path: root, root, preselected },
          ctx.signal,
        );
        read++;
        continue;
      }
      let names = await fsCall(() => readdir(root));
      if (categoryId === "downloads") {
        names = names.filter((name) => !name.startsWith("."));
      }
      const inside: Found = { items: [], unreadable: found.unreadable };
      await drain(names, MEASURED_AT_ONCE, async (name) => {
        const path = join(root, name);
        const preselected = location.preselects(name);
        await addChild(inside, { categoryId, path, root, preselected });
        return [];
      });
      const largest = inside.items.sort(byBytesThenPath);
      found.items = found.items.concat(largest.slice(0, location.limit));
      read++;
    } catch (error) {
      ctx.signal?.throwIfAborted();
      const code = errorCode(error);
      if (code === undefined) throw error;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        locked.push({ path: root, error });
      }
    }
  }

  const [first] = locked;
  if (first && read === 0) {
    return failed(categoryId, first.path, first.error);
  }
  for (const { path, error } of locked) {
    skip(found, path, error, ctx.signal);
  }
  return done(categoryId, found);
}

async function search(
  categoryId: "modules" | "large",
  ctx: CollectContext,
): Promise<CategoryResult> {
  const found: Found = { items: [], unreadable: [] };
  try {
    const unreadable =
      categoryId === "modules"
        ? await addStaleModules(found, ctx)
        : await addLargeFiles(found, ctx);
    for (const path of unreadable) found.unreadable.push(path);
  } catch (error) {
    ctx.signal?.throwIfAborted();
    return failed(categoryId, ctx.home, error);
  }
  return done(categoryId, found);
}

async function addStaleModules(
  found: Found,
  { home, now, signal }: CollectContext,
): Promise<string[]> {
  const { folders, unreadable } = await findNodeModules(home, signal);
  await drain(folders, MEASURED_AT_ONCE, async (path) => {
    try {
      if (await isStaleProject(path, home, now, signal)) {
        await addMeasured(
          found,
          { categoryId: "modules", path, root: home, preselected: false },
          signal,
        );
      }
    } catch (error) {
      skip(found, path, error, signal);
    }
    return [];
  });
  return unreadable;
}

async function addLargeFiles(
  found: Found,
  { home, signal, largeFileBytes = LARGE_FILE_BYTES }: CollectContext,
): Promise<string[]> {
  const { files, unreadable } = await findLargeFiles(
    home,
    largeFileBytes,
    signal,
  );
  for (const { path, ...size } of files) {
    add(
      found,
      { categoryId: "large", path, root: home, preselected: false },
      { ...size, incomplete: false },
    );
  }
  return unreadable;
}
