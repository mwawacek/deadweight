import { basename } from "node:path";
import {
  CATEGORY_IDS,
  type CategoryResult,
  type ScanEvent,
  type ScanItem,
} from "@deadweight/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemo, DEMO_HOME } from "../src/main/demo.ts";
import { createSystem } from "../src/main/system.ts";

vi.mock("electron", () => ({ shell: {} }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function scan(demo: ReturnType<typeof createDemo>) {
  const events: ScanEvent[] = [];
  const results = demo.scanner({
    signal: new AbortController().signal,
    onEvent: (event) => events.push(event),
  });
  await vi.runAllTimersAsync();
  return { events, results: await results };
}

const itemsOf = (results: CategoryResult[]): ScanItem[] =>
  results.flatMap((result) => (result.status === "done" ? result.items : []));

describe("createDemo", () => {
  it("starts and finishes every category", async () => {
    const { events, results } = await scan(createDemo());
    const finished = events.flatMap((event) =>
      event.type === "finished" ? [event.result.categoryId] : [],
    );
    expect(events.filter((event) => event.type === "started")).toHaveLength(
      CATEGORY_IDS.length,
    );
    expect(finished.toSorted()).toEqual([...CATEGORY_IDS].sort());
    expect(results.map((result) => result.categoryId)).toEqual(CATEGORY_IDS);
  });

  it("takes a moment to measure", async () => {
    const onEvent = vi.fn();
    const { scanner } = createDemo();
    const results = scanner({ signal: new AbortController().signal, onEvent });
    await vi.advanceTimersByTimeAsync(0);
    expect(onEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "finished" }),
    );
    await vi.runAllTimersAsync();
    await results;
  });

  it("shows every state and only invented paths", async () => {
    const { results } = await scan(createDemo());
    expect(results.some((result) => result.status === "failed")).toBe(true);
    expect(
      results.some(
        (result) => result.status === "done" && result.unreadable.length > 0,
      ),
    ).toBe(true);
    const items = itemsOf(results);
    expect(items.some((item) => item.incomplete)).toBe(true);
    expect(items.some((item) => item.preselected)).toBe(true);
    expect(items.some((item) => !item.preselected)).toBe(true);
    for (const { path, root } of items) {
      expect(path.startsWith(`${DEMO_HOME}/`)).toBe(true);
      expect(path.startsWith(root)).toBe(true);
    }
    expect(new Set(items.map((item) => item.path)).size).toBe(items.length);
  });

  it("preselects what a real scan would", async () => {
    const { results } = await scan(createDemo());
    const manual = itemsOf(results)
      .filter((item) => !item.preselected)
      .filter(({ categoryId }) =>
        ["caches", "logs", "xcode", "dev"].includes(categoryId),
      );
    expect(manual.map((item) => basename(item.path)).sort()).toEqual([
      "Google",
      "com.apple.Safari",
      "huggingface",
      "iPhone18,1 26.1 (23B85)",
    ]);
  });

  it("misses a locked folder in every search of the home folder", async () => {
    const { results } = await scan(createDemo());
    const locked = `${DEMO_HOME}/Downloads`;
    for (const result of results) {
      if (result.categoryId === "downloads") {
        expect(result).toMatchObject({ status: "failed", path: locked });
      } else {
        const searched = ["modules", "large"].includes(result.categoryId);
        const unreadable = searched ? [locked] : [];
        expect(result).toMatchObject({ status: "done", unreadable });
      }
    }
  });

  it("stops when the scan is aborted", async () => {
    const controller = new AbortController();
    const onEvent = vi.fn();
    const results = createDemo().scanner({
      signal: controller.signal,
      onEvent,
    });
    controller.abort();
    await expect(results).rejects.toThrow();
    onEvent.mockClear();
    await vi.runAllTimersAsync();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("moves items for good, except for one", async () => {
    const demo = createDemo();
    const items = itemsOf((await scan(demo)).results);
    const failed: string[] = [];
    for (const item of items) {
      await expect(
        demo.verify(item, new AbortController().signal),
      ).resolves.toEqual({ ok: true });
      const moved = demo.platform.trash(item.path).catch(() => {
        failed.push(item.path);
      });
      await vi.runAllTimersAsync();
      await moved;
    }
    expect(failed).toHaveLength(1);

    const left = itemsOf((await scan(demo)).results);
    expect(left.map((item) => item.path)).toEqual(failed);
  });

  it("frees the space only when the Trash is emptied", async () => {
    const demo = createDemo();
    const { platform } = demo;
    const [item] = itemsOf((await scan(demo)).results);
    if (!item) throw new Error("The demo has no items");
    const empty = async () => {
      const result = platform.emptyTrash();
      await vi.runAllTimersAsync();
      await expect(result).resolves.toEqual({ ok: true, value: null });
    };

    await empty();
    const before = await platform.diskUsage();
    const moved = platform.trash(item.path);
    await vi.runAllTimersAsync();
    await moved;
    expect(await platform.diskUsage()).toEqual(before);

    await empty();
    const after = await platform.diskUsage();
    expect(after.freeBytes).toBe(before.freeBytes + item.bytes);
    expect(after.totalBytes).toBe(before.totalBytes);
    await empty();
    expect(await platform.diskUsage()).toEqual(after);
  });
});

describe("createSystem", () => {
  it("refuses to exist in demo mode", async () => {
    vi.stubEnv("DEADWEIGHT_DEMO", "1");
    await expect(createSystem()).rejects.toThrow("demo");
  });
});
