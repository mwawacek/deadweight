import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import { isStaleDownload, isStaleProject } from "./age.ts";
import { homeOfFixedFolder } from "./collect.ts";
import type { ScanItem } from "./types.ts";
import { errorCode } from "./walk.ts";

export type VerifyFailure =
  "missing" | "changed" | "symlink" | "outside-root" | "not-old";

export interface VerifyContext {
  now: number;
  signal?: AbortSignal;
}

/**
 * Whether the item still is what the scan found, at a place its category may
 * touch, and still as old as the category says. To be called right before the
 * item is moved to the Trash. Rejects if aborted.
 */
export async function verifyItem(
  item: ScanItem,
  ctx: VerifyContext,
): Promise<{ ok: true } | { ok: false; code: VerifyFailure }> {
  try {
    const code = await findProblem(item, ctx);
    return code === undefined ? { ok: true } : { ok: false, code };
  } catch (error) {
    const code = errorCode(error);
    if (code === undefined) throw error;
    const gone = code === "ENOENT" || code === "ENOTDIR";
    // What cannot be checked must not pass as unchanged.
    return { ok: false, code: gone ? "missing" : "changed" };
  }
}

async function findProblem(
  item: ScanItem,
  ctx: VerifyContext,
): Promise<VerifyFailure | undefined> {
  const swapped = await findSwap(item);
  if (swapped) return swapped;
  if (!(await isInPlace(item))) return "outside-root";
  if (item.categoryId === "modules" || item.categoryId === "downloads") {
    if (!(await isStillOld(item, ctx))) return "not-old";
    // Checking the age can take long enough for a folder above to be replaced.
    if (!(await isInPlace(item))) return "outside-root";
  }
  // Again and last, so that hardly any time is left to swap the item unnoticed.
  return findSwap(item);
}

async function findSwap({
  path,
  identity,
}: ScanItem): Promise<VerifyFailure | undefined> {
  const stats = await lstat(path, { bigint: true });
  if (stats.isSymbolicLink()) return "symlink";
  const same = stats.dev === identity.dev && stats.ino === identity.ino;
  return same ? undefined : "changed";
}

/** By the rules of the scan; what cannot be read counts as not old. */
function isStillOld(
  { categoryId, path, root }: ScanItem,
  { now, signal }: VerifyContext,
): Promise<boolean> {
  return categoryId === "modules"
    ? isStaleProject(path, root, now, signal)
    : isStaleDownload(path, now, signal);
}

async function isInPlace({
  categoryId,
  path,
  root,
}: ScanItem): Promise<boolean> {
  if (path === root) {
    const home = homeOfFixedFolder(categoryId, root);
    if (home === undefined) return false;
    // Differs if a folder between the two became a link.
    const actual = relative(await realpath(home), await realpath(root));
    return actual === relative(home, root);
  }
  // The scan never enters a linked location. Were it one now, item and root
  // would both resolve to its target and look fine relative to each other.
  if ((await lstat(root)).isSymbolicLink()) return false;
  return isStrictlyInside(relative(await realpath(root), await realpath(path)));
}

/** Takes a path relative to the folder in question. */
function isStrictlyInside(path: string): boolean {
  return (
    path !== "" && path !== ".." && !path.startsWith("../") && !isAbsolute(path)
  );
}
