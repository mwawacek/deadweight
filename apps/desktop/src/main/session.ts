import { randomUUID } from "node:crypto";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import {
  CATEGORY_IDS,
  type CategoryId,
  type CategoryResult,
  type ScanEvent,
  type ScanItem,
  type VerifyFailure,
} from "@deadweight/core";
import type {
  CategoryView,
  DeadweightApi,
  ItemView,
  ScanUpdate,
  TrashOutcome,
} from "../shared/contract.ts";
import type { Platform } from "./platform.ts";

export type Scanner = (o: {
  signal: AbortSignal;
  onEvent(e: ScanEvent): void;
}) => Promise<CategoryResult[]>;

export type Verifier = (
  item: ScanItem,
  signal: AbortSignal,
) => Promise<{ ok: true } | { ok: false; code: VerifyFailure }>;

interface Scan {
  id: string;
  controller: AbortController;
  running: boolean;
  finished: Set<CategoryId>;
  /** What may be moved to the Trash, by ID. */
  items: Map<string, ScanItem>;
}

/**
 * Holds the last scan and is the only way from an ID to a path: callers never
 * pass paths, and only items of that scan reach the Trash. The shape of what the
 * renderer sends has been checked in `ipc.ts` by then.
 */
export function createSession(deps: {
  scanner: Scanner;
  verify: Verifier;
  platform: Platform;
  home: string;
  emit(u: ScanUpdate): void;
}): Omit<DeadweightApi, "onScanEvent" | "getAppInfo"> & { dispose(): void } {
  const { scanner, verify, platform, home } = deps;
  let current: Scan | undefined;
  /** Aborted for good once the window is gone. */
  const closing = new AbortController();
  /** Whether items are being moved or the Trash is being emptied. */
  let changingTrash = false;

  const isActive = (scan: Scan) => scan === current && scan.running;

  /** A window that cannot be reached must not break the scan. */
  function emit(update: ScanUpdate): void {
    try {
      deps.emit(update);
    } catch (error) {
      console.error("Sending a scan update failed", error);
    }
  }

  function handle(scan: Scan, event: ScanEvent): void {
    if (!isActive(scan)) return;
    if (event.type === "started") {
      emit({ scanId: scan.id, ...event });
      return;
    }
    const { result } = event;
    scan.finished.add(result.categoryId);
    if (result.status === "done") {
      for (const item of result.items) scan.items.set(item.id, item);
    }
    const category = toCategoryView(result, home);
    emit({ scanId: scan.id, type: "finished", category });
  }

  async function run(scan: Scan): Promise<void> {
    if (!isActive(scan)) return;
    try {
      await scanner({
        signal: scan.controller.signal,
        onEvent: (event) => handle(scan, event),
      });
    } catch (error) {
      if (!isActive(scan)) return;
      console.error("The scan failed", error);
      // Parts of it may still be walking the disk.
      scan.controller.abort();
      // Otherwise the UI would wait for these forever.
      for (const categoryId of CATEGORY_IDS) {
        if (scan.finished.has(categoryId)) continue;
        handle(scan, {
          type: "finished",
          result: { status: "failed", categoryId, code: "unknown", path: home },
        });
      }
    }
    if (!isActive(scan)) return;
    scan.running = false;
    emit({ scanId: scan.id, type: "completed" });
  }

  async function moveToTrash(
    scan: Scan,
    itemId: string,
  ): Promise<TrashOutcome> {
    const item = scan.items.get(itemId);
    if (!item) return { itemId, ok: false, code: "unknown-item" };
    try {
      const verdict = await verify(item, closing.signal);
      if (!verdict.ok) return { itemId, ok: false, code: verdict.code };
      // The window may have closed while the item was verified.
      closing.signal.throwIfAborted();
      await platform.trash(item.path);
    } catch (error) {
      if (!closing.signal.aborted) {
        console.error("Moving an item to the Trash failed", error);
      }
      return { itemId, ok: false, code: "trash-failed" };
    }
    scan.items.delete(itemId);
    return { itemId, ok: true };
  }

  return {
    async startScan() {
      if (closing.signal.aborted || changingTrash || current?.running) {
        return { ok: false, code: "busy" };
      }
      const scan: Scan = {
        id: randomUUID(),
        controller: new AbortController(),
        running: true,
        finished: new Set(),
        items: new Map(),
      };
      current = scan;
      // Later, so that the caller knows the ID before the first update.
      setImmediate(() => void run(scan));
      return { ok: true, value: { scanId: scan.id } };
    },

    async trashItems(scanId, itemIds) {
      if (closing.signal.aborted || changingTrash) {
        return { ok: false, code: "busy" };
      }
      const scan = current;
      if (scan?.id !== scanId) return { ok: false, code: "stale-scan" };

      changingTrash = true;
      try {
        const outcomes: TrashOutcome[] = [];
        for (const itemId of outerFirst(scan, itemIds)) {
          outcomes.push(
            closing.signal.aborted
              ? { itemId, ok: false, code: "trash-failed" }
              : await moveToTrash(scan, itemId),
          );
        }
        return { ok: true, value: outcomes };
      } finally {
        changingTrash = false;
      }
    },

    async revealItem(scanId, itemId) {
      if (current?.id !== scanId) return { ok: false, code: "stale-scan" };
      const item = current.items.get(itemId);
      if (!item) return { ok: false, code: "unknown-item" };
      platform.reveal(item.path);
      return { ok: true, value: null };
    },

    async emptyTrash() {
      if (closing.signal.aborted || changingTrash) {
        return { ok: false, code: "busy" };
      }
      changingTrash = true;
      try {
        return await platform.emptyTrash();
      } catch (error) {
        console.error("Emptying the Trash failed", error);
        return { ok: false, code: "failed" };
      } finally {
        changingTrash = false;
      }
    },

    async getDiskUsage() {
      try {
        return { ok: true, value: await platform.diskUsage() };
      } catch (error) {
        console.error("Reading the disk usage failed", error);
        return { ok: false, code: "failed" };
      }
    },

    async openPrivacySettings() {
      try {
        await platform.openPrivacySettings();
        return { ok: true, value: null };
      } catch (error) {
        console.error("Opening System Settings failed", error);
        return { ok: false, code: "failed" };
      }
    },

    dispose() {
      closing.abort();
      const scan = current;
      current = undefined;
      scan?.controller.abort();
    },
  };
}

/**
 * Moving an item changes the date of its folder. That must not make a project
 * around it look recent whose node_modules is to be moved as well.
 */
function outerFirst(scan: Scan, itemIds: string[]): string[] {
  const depth = (id: string) => scan.items.get(id)?.path.split(sep).length ?? 0;
  return [...new Set(itemIds)].sort((a, b) => depth(a) - depth(b));
}

function toCategoryView(result: CategoryResult, home: string): CategoryView {
  if (result.status === "failed") {
    return { ...result, path: shorten(result.path, home) };
  }
  return {
    status: "done",
    categoryId: result.categoryId,
    items: result.items.map((item) => toItemView(item, home)),
    unreadable: result.unreadable.map((path) => shorten(path, home)),
  };
}

/** Lists its fields one by one, so nothing internal slips through to the UI. */
function toItemView(item: ScanItem, home: string): ItemView {
  return {
    id: item.id,
    name: basename(item.path),
    displayPath: shorten(item.path, home),
    bytes: item.bytes,
    incomplete: item.incomplete,
    preselected: item.preselected,
  };
}

/** Writes ~ for the home folder. */
function shorten(path: string, home: string): string {
  const inside = relative(home, path);
  const outside =
    inside === ".." || inside.startsWith("../") || isAbsolute(inside);
  return outside ? path : join("~", inside);
}
