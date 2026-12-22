import type { ScanEvent, ScanItem } from "@deadweight/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../src/main/platform.ts";
import {
  createSession,
  type Scanner,
  type Verifier,
} from "../src/main/session.ts";
import type { ScanUpdate } from "../src/shared/contract.ts";

const HOME = "/Users/test";

function item(id: string, path = `${HOME}/Library/Caches/${id}`): ScanItem {
  return {
    id,
    categoryId: "caches",
    path,
    root: `${HOME}/Library/Caches`,
    bytes: 5,
    incomplete: false,
    preselected: true,
    identity: { dev: 1n, ino: 2n },
  };
}

function finished(...items: ScanItem[]): ScanEvent {
  return {
    type: "finished",
    result: { status: "done", categoryId: "caches", items, unreadable: [] },
  };
}

const nextMacrotask = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const scans: {
    signal: AbortSignal;
    onEvent(event: ScanEvent): void;
    end: PromiseWithResolvers<[]>;
  }[] = [];
  const scanner: Scanner = (options) => {
    const end = Promise.withResolvers<[]>();
    scans.push({ ...options, end });
    return end.promise;
  };
  const platform = {
    trash: vi.fn<Platform["trash"]>(async () => {}),
    reveal: vi.fn<Platform["reveal"]>(),
    emptyTrash: vi.fn<Platform["emptyTrash"]>(async () => ({
      ok: true,
      value: null,
    })),
    diskUsage: vi.fn<Platform["diskUsage"]>(async () => ({
      totalBytes: 10,
      freeBytes: 4,
    })),
    openPrivacySettings: vi.fn<Platform["openPrivacySettings"]>(async () => {}),
  };
  const verify = vi.fn<Verifier>(async () => ({ ok: true }));
  const updates: ScanUpdate[] = [];
  const emit = vi.fn((update: ScanUpdate) => {
    updates.push(update);
  });
  const session = createSession({
    scanner,
    verify,
    platform,
    home: HOME,
    emit,
  });

  async function start() {
    const result = await session.startScan();
    await nextMacrotask();
    const scan = scans.at(-1);
    if (!result.ok || !scan) throw new Error("The scan did not start");
    return { ...scan, scanId: result.value.scanId };
  }
  /** Starts a scan and completes it with these items. */
  async function scanned(...items: ScanItem[]): Promise<string> {
    const { scanId, onEvent, end } = await start();
    onEvent(finished(...items));
    end.resolve([]);
    await vi.waitFor(() =>
      expect(updates.at(-1)).toEqual({ scanId, type: "completed" }),
    );
    return scanId;
  }
  return { session, platform, verify, updates, emit, scans, start, scanned };
}

let t: ReturnType<typeof setup>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  t = setup();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("scanning", () => {
  it("passes on events as views without paths to act on", async () => {
    const { scanId, onEvent, end } = await t.start();
    onEvent({ type: "started", categoryId: "caches" });
    onEvent(finished(item("a")));
    end.resolve([]);
    await vi.waitFor(() => expect(t.updates).toHaveLength(3));

    expect(t.updates).toEqual([
      { scanId, type: "started", categoryId: "caches" },
      {
        scanId,
        type: "finished",
        category: {
          status: "done",
          categoryId: "caches",
          items: [
            {
              id: "a",
              name: "a",
              displayPath: "~/Library/Caches/a",
              bytes: 5,
              incomplete: false,
              preselected: true,
            },
          ],
          unreadable: [],
        },
      },
      { scanId, type: "completed" },
    ]);
  });

  it("shortens the home folder by path segment", async () => {
    const { onEvent } = await t.start();
    onEvent({
      type: "finished",
      result: {
        status: "done",
        categoryId: "large",
        items: [item("a", `${HOME}er/movie`), item("b", `${HOME}/..movie`)],
        unreadable: [HOME, `${HOME}/locked`, "/Volumes/x"],
      },
    });
    onEvent({
      type: "finished",
      result: {
        status: "failed",
        categoryId: "downloads",
        code: "access-denied",
        path: `${HOME}/Downloads`,
      },
    });
    expect(t.updates).toMatchObject([
      {
        category: {
          items: [
            { displayPath: `${HOME}er/movie` },
            { displayPath: "~/..movie" },
          ],
          unreadable: ["~", "~/locked", "/Volumes/x"],
        },
      },
      {
        category: {
          status: "failed",
          code: "access-denied",
          path: "~/Downloads",
        },
      },
    ]);
  });

  it("refuses a second scan from the first call on", async () => {
    const first = t.session.startScan();
    const second = t.session.startScan();
    expect((await first).ok).toBe(true);
    expect(await second).toEqual({ ok: false, code: "busy" });
    await nextMacrotask();
    expect(await t.session.startScan()).toEqual({ ok: false, code: "busy" });
    expect(t.scans).toHaveLength(1);
  });

  it("starts the scanner only after the caller knows the scan ID", async () => {
    await t.session.startScan();
    expect(t.scans).toHaveLength(0);
    await nextMacrotask();
    expect(t.scans).toHaveLength(1);
  });

  it("never starts the scanner if disposed before", async () => {
    await t.session.startScan();
    t.session.dispose();
    await nextMacrotask();
    expect(t.scans).toHaveLength(0);
    expect(t.updates).toEqual([]);
  });

  it.each(["resolves", "rejects"])(
    "ends a scan that %s although no update gets through",
    async (outcome) => {
      t.emit.mockImplementation(() => {
        throw new Error("window is gone");
      });
      const { scanId, onEvent, end } = await t.start();
      expect(() => onEvent(finished(item("a")))).not.toThrow();
      if (outcome === "resolves") end.resolve([]);
      else end.reject(new Error("broken"));
      await nextMacrotask();

      expect(t.emit).toHaveBeenLastCalledWith({ scanId, type: "completed" });
      expect(log).toHaveBeenCalled();
      expect((await t.session.startScan()).ok).toBe(true);
    },
  );

  it("gives every scan its own ID and drops late events", async () => {
    const first = await t.scanned(item("a"));
    const second = await t.start();
    expect(second.scanId).not.toBe(first);

    const before = t.updates.length;
    t.scans[0]?.onEvent(finished(item("late")));
    expect(t.updates).toHaveLength(before);
    expect(await t.session.trashItems(second.scanId, ["late", "a"])).toEqual({
      ok: true,
      value: [
        { itemId: "late", ok: false, code: "unknown-item" },
        { itemId: "a", ok: false, code: "unknown-item" },
      ],
    });
  });

  it("fails unfinished categories if the scanner rejects", async () => {
    const { scanId, signal, onEvent, end } = await t.start();
    onEvent(finished(item("a")));
    end.reject(new Error("broken"));
    await vi.waitFor(() =>
      expect(t.updates.at(-1)).toEqual({ scanId, type: "completed" }),
    );

    expect(t.updates.slice(1, -1)).toEqual(
      ["logs", "xcode", "dev", "modules", "downloads", "large"].map(
        (categoryId) => ({
          scanId,
          type: "finished",
          category: {
            status: "failed",
            categoryId,
            code: "unknown",
            path: "~",
          },
        }),
      ),
    );
    expect(log).toHaveBeenCalledOnce();
    // Whatever part of the scanner is still at work has to stop.
    expect(signal.aborted).toBe(true);
    expect((await t.session.trashItems(scanId, ["a"])).ok).toBe(true);
    expect((await t.session.startScan()).ok).toBe(true);
  });

  it("aborts and stays silent once disposed", async () => {
    const { scanId, signal, onEvent, end } = await t.start();
    onEvent(finished(item("a")));
    t.session.dispose();
    expect(signal.aborted).toBe(true);

    onEvent(finished(item("b")));
    end.reject(signal.reason);
    await nextMacrotask();
    expect(t.updates).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
    const busy = { ok: false, code: "busy" };
    expect(await t.session.trashItems(scanId, ["a"])).toEqual(busy);
    expect(await t.session.startScan()).toEqual(busy);
    expect(await t.session.emptyTrash()).toEqual(busy);
    expect(t.platform.trash).not.toHaveBeenCalled();
    expect(t.platform.emptyTrash).not.toHaveBeenCalled();
  });
});

describe("trashItems", () => {
  it("moves known items only, each verified right before", async () => {
    const scanId = await t.scanned(item("a"), item("b"));
    const order: string[] = [];
    t.verify.mockImplementation(async ({ id }) => {
      order.push(`verify ${id}`);
      return { ok: true };
    });
    t.platform.trash.mockImplementation(async (path) => {
      order.push(`trash ${path}`);
    });

    const result = await t.session.trashItems(scanId, [
      "b",
      "/etc/passwd",
      "a",
    ]);

    expect(result).toEqual({
      ok: true,
      value: expect.arrayContaining([
        { itemId: "b", ok: true },
        { itemId: "/etc/passwd", ok: false, code: "unknown-item" },
        { itemId: "a", ok: true },
      ]),
    });
    expect(order).toEqual([
      "verify b",
      `trash ${HOME}/Library/Caches/b`,
      "verify a",
      `trash ${HOME}/Library/Caches/a`,
    ]);
  });

  it("moves outer items first, as moving touches the folder around", async () => {
    const paths = [
      `${HOME}/mono/packages/a/node_modules`,
      `${HOME}/mono/node_modules`,
      `${HOME}/mono/packages/a/b/node_modules`,
    ];
    const scanId = await t.scanned(...paths.map((path) => item(path, path)));
    await t.session.trashItems(scanId, paths);
    expect(t.platform.trash.mock.calls.flat()).toEqual([
      paths[1],
      paths[0],
      paths[2],
    ]);
  });

  it("refuses the ID of an earlier scan", async () => {
    const old = await t.scanned(item("a"));
    await t.scanned(item("a"));
    expect(await t.session.trashItems(old, ["a"])).toEqual({
      ok: false,
      code: "stale-scan",
    });
    expect(t.platform.trash).not.toHaveBeenCalled();
  });

  it("moves the rest if one item is missing", async () => {
    const scanId = await t.scanned(item("a"), item("b"), item("c"));
    t.verify.mockImplementation(async ({ id }) =>
      id === "b" ? { ok: false, code: "missing" } : { ok: true },
    );
    expect(await t.session.trashItems(scanId, ["a", "b", "c"])).toEqual({
      ok: true,
      value: [
        { itemId: "a", ok: true },
        { itemId: "b", ok: false, code: "missing" },
        { itemId: "c", ok: true },
      ],
    });
    expect(t.platform.trash.mock.calls).toEqual([
      [`${HOME}/Library/Caches/a`],
      [`${HOME}/Library/Caches/c`],
    ]);
  });

  it("carries on after a failed move, which can be retried", async () => {
    const scanId = await t.scanned(item("a"), item("b"));
    t.platform.trash.mockRejectedValueOnce(new Error("no"));
    expect(await t.session.trashItems(scanId, ["a", "b"])).toEqual({
      ok: true,
      value: [
        { itemId: "a", ok: false, code: "trash-failed" },
        { itemId: "b", ok: true },
      ],
    });
    expect(log).toHaveBeenCalledOnce();
    expect(await t.session.trashItems(scanId, ["a"])).toEqual({
      ok: true,
      value: [{ itemId: "a", ok: true }],
    });
  });

  it("never moves an item whose check breaks", async () => {
    const scanId = await t.scanned(item("a"));
    t.verify.mockRejectedValueOnce(new TypeError("unexpected"));
    expect(await t.session.trashItems(scanId, ["a"])).toEqual({
      ok: true,
      value: [{ itemId: "a", ok: false, code: "trash-failed" }],
    });
    expect(t.platform.trash).not.toHaveBeenCalled();
  });

  it("moves an item once, however often it is asked to", async () => {
    const scanId = await t.scanned(item("a"));
    expect(await t.session.trashItems(scanId, ["a", "a"])).toEqual({
      ok: true,
      value: [{ itemId: "a", ok: true }],
    });
    expect(await t.session.trashItems(scanId, ["a"])).toEqual({
      ok: true,
      value: [{ itemId: "a", ok: false, code: "unknown-item" }],
    });
    expect(t.platform.trash).toHaveBeenCalledOnce();
  });

  it("works on finished categories during a scan", async () => {
    const { scanId, onEvent } = await t.start();
    onEvent(finished(item("a")));
    expect(await t.session.trashItems(scanId, ["a"])).toEqual({
      ok: true,
      value: [{ itemId: "a", ok: true }],
    });
  });

  it("stops before the next item once disposed", async () => {
    const scanId = await t.scanned(item("a"), item("b"), item("c"));
    t.platform.trash.mockImplementationOnce(async () => t.session.dispose());
    expect(await t.session.trashItems(scanId, ["a", "b", "c"])).toEqual({
      ok: true,
      value: [
        { itemId: "a", ok: true },
        { itemId: "b", ok: false, code: "trash-failed" },
        { itemId: "c", ok: false, code: "trash-failed" },
      ],
    });
    expect(t.verify).toHaveBeenCalledOnce();
    expect(t.platform.trash).toHaveBeenCalledOnce();
  });

  it("does not move an item if disposed while it is verified", async () => {
    const scanId = await t.scanned(item("a"));
    t.verify.mockImplementationOnce(async () => {
      t.session.dispose();
      return { ok: true };
    });

    expect(await t.session.trashItems(scanId, ["a"])).toEqual({
      ok: true,
      value: [{ itemId: "a", ok: false, code: "trash-failed" }],
    });
    expect(t.platform.trash).not.toHaveBeenCalled();
  });

  it("ends a check that still runs once disposed", async () => {
    const scanId = await t.scanned(item("a"), item("b"));
    t.verify.mockImplementationOnce(
      (_item, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const moving = t.session.trashItems(scanId, ["a", "b"]);
    t.session.dispose();

    expect(await moving).toEqual({
      ok: true,
      value: [
        { itemId: "a", ok: false, code: "trash-failed" },
        { itemId: "b", ok: false, code: "trash-failed" },
      ],
    });
    expect(t.platform.trash).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("can still check items after the scan broke off", async () => {
    const { scanId, onEvent, end } = await t.start();
    onEvent(finished(item("a")));
    end.reject(new Error("broken"));
    await vi.waitFor(() =>
      expect(t.updates.at(-1)).toEqual({ scanId, type: "completed" }),
    );
    await t.session.trashItems(scanId, ["a"]);
    expect(t.verify.mock.calls[0]?.[1].aborted).toBe(false);
  });
});

describe("busy", () => {
  const busy = { ok: false, code: "busy" };

  it("blocks everything else while items are moved", async () => {
    const scanId = await t.scanned(item("a"), item("b"));
    const gate = Promise.withResolvers<void>();
    t.platform.trash.mockReturnValueOnce(gate.promise);
    const moving = t.session.trashItems(scanId, ["a"]);

    expect(await t.session.startScan()).toEqual(busy);
    expect(await t.session.trashItems(scanId, ["b"])).toEqual(busy);
    expect(await t.session.emptyTrash()).toEqual(busy);
    expect(t.platform.emptyTrash).not.toHaveBeenCalled();

    gate.resolve();
    expect((await moving).ok).toBe(true);
    expect((await t.session.startScan()).ok).toBe(true);
  });

  it("blocks everything else while the Trash is emptied", async () => {
    const scanId = await t.scanned(item("a"));
    const gate = Promise.withResolvers<{ ok: true; value: null }>();
    t.platform.emptyTrash.mockReturnValueOnce(gate.promise);
    const emptying = t.session.emptyTrash();

    expect(await t.session.startScan()).toEqual(busy);
    expect(await t.session.trashItems(scanId, ["a"])).toEqual(busy);
    expect(await t.session.emptyTrash()).toEqual(busy);

    gate.resolve({ ok: true, value: null });
    expect(await emptying).toEqual({ ok: true, value: null });
    expect((await t.session.trashItems(scanId, ["a"])).ok).toBe(true);
  });
});

describe("emptyTrash", () => {
  it("is allowed during a scan and passes the reason on", async () => {
    await t.start();
    t.platform.emptyTrash.mockResolvedValueOnce({
      ok: false,
      code: "automation-denied",
    });
    expect(await t.session.emptyTrash()).toEqual({
      ok: false,
      code: "automation-denied",
    });
  });

  it("fails without staying busy if the platform throws", async () => {
    t.platform.emptyTrash.mockRejectedValueOnce(new Error("no"));
    expect(await t.session.emptyTrash()).toEqual({ ok: false, code: "failed" });
    expect((await t.session.emptyTrash()).ok).toBe(true);
  });
});

describe("revealItem", () => {
  it("shows known items of the current scan only", async () => {
    const scanId = await t.scanned(item("a"));
    const reveal = t.session.revealItem;
    expect(await reveal("old", "a")).toEqual({ ok: false, code: "stale-scan" });
    expect(await reveal(scanId, "/etc")).toEqual({
      ok: false,
      code: "unknown-item",
    });
    expect(t.platform.reveal).not.toHaveBeenCalled();
    expect(await reveal(scanId, "a")).toEqual({ ok: true, value: null });
    expect(t.platform.reveal).toHaveBeenCalledWith(`${HOME}/Library/Caches/a`);
  });
});

describe("system calls", () => {
  it("reports disk usage or that it failed", async () => {
    expect(await t.session.getDiskUsage()).toEqual({
      ok: true,
      value: { totalBytes: 10, freeBytes: 4 },
    });
    t.platform.diskUsage.mockRejectedValueOnce(new Error("no"));
    expect(await t.session.getDiskUsage()).toEqual({
      ok: false,
      code: "failed",
    });
  });

  it("opens the privacy settings", async () => {
    expect(await t.session.openPrivacySettings()).toEqual({
      ok: true,
      value: null,
    });
    expect(t.platform.openPrivacySettings).toHaveBeenCalledOnce();
    t.platform.openPrivacySettings.mockRejectedValueOnce(new Error("no"));
    expect(await t.session.openPrivacySettings()).toEqual({
      ok: false,
      code: "failed",
    });
    expect(log).toHaveBeenCalledOnce();
  });
});
