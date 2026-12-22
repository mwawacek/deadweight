import { dirname } from "node:path";
import {
  CATEGORY_IDS,
  type CategoryId,
  type CategoryResult,
  type ScanItem,
} from "./types.ts";

/**
 * For the categories that can overlap. The others are capped folder by folder
 * while they are collected.
 */
const LIMITS: Partial<Record<CategoryId, number>> = {
  modules: 40,
  downloads: 50,
  large: 40,
};

export function byBytesThenPath(a: ScanItem, b: ScanItem): number {
  if (a.bytes !== b.bytes) return b.bytes - a.bytes;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/**
 * Makes every path count once, then applies the caps: of two items with the
 * same path the earlier category wins, and an item inside another one is
 * dropped.
 */
export function reconcile(results: CategoryResult[]): CategoryResult[] {
  const kept = withoutOverlaps(
    results.flatMap((result) => (result.status === "done" ? result.items : [])),
  );
  return results.map((result) =>
    result.status === "done"
      ? {
          ...result,
          items: capped(
            result.categoryId,
            result.items.filter((item) => kept.has(item)),
          ),
        }
      : result,
  );
}

function withoutOverlaps(items: ScanItem[]): Set<ScanItem> {
  const priority = (item: ScanItem) => CATEGORY_IDS.indexOf(item.categoryId);
  const byPriority = items.toSorted((a, b) => priority(a) - priority(b));
  const byPath = new Map<string, ScanItem>();
  for (const item of byPriority) {
    if (!byPath.has(item.path)) byPath.set(item.path, item);
  }
  return new Set(
    [...byPath.values()].filter((item) => !hasOuter(item.path, byPath)),
  );
}

/** Whether a folder above `path` is itself an item. */
function hasOuter(path: string, byPath: Map<string, ScanItem>): boolean {
  for (let child = path; dirname(child) !== child; child = dirname(child)) {
    if (byPath.has(dirname(child))) return true;
  }
  return false;
}

function capped(categoryId: CategoryId, items: ScanItem[]): ScanItem[] {
  return items.toSorted(byBytesThenPath).slice(0, LIMITS[categoryId]);
}
