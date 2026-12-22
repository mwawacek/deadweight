import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scan } from "../src/scan.ts";
import {
  CATEGORY_IDS,
  type CategoryResult,
  type ScanEvent,
} from "../src/types.ts";
import { makeHome } from "./fixtures.ts";

const MiB = 1_048_576;
const NOW = Date.now() + 100 * 86_400_000;

let fixture: Awaited<ReturnType<typeof makeHome>>;
let home: string;
let events: ScanEvent[];

beforeEach(async () => {
  fixture = await makeHome();
  home = fixture.home;
  events = [];
});

afterEach(async () => {
  await fixture.cleanup();
});

const onEvent = (event: ScanEvent) => events.push(event);
const run = () => scan({ home, now: NOW, largeFileBytes: 2 * MiB, onEvent });

function itemPaths(results: CategoryResult[]): string[] {
  return results.flatMap((result) =>
    result.status === "done" ? result.items.map((item) => item.path) : [],
  );
}

describe("scan", () => {
  it("finds nothing in an empty home", async () => {
    expect(await run()).toEqual(
      CATEGORY_IDS.map((categoryId) => ({
        status: "done",
        categoryId,
        items: [],
        unreadable: [],
      })),
    );
  });

  it("starts and finishes every category once with the returned result", async () => {
    await fixture.file("Library/Caches/app/data", MiB);

    const results = await run();

    for (const [index, categoryId] of CATEGORY_IDS.entries()) {
      const own = events.filter((event) =>
        event.type === "started"
          ? event.categoryId === categoryId
          : event.result.categoryId === categoryId,
      );
      expect(own).toEqual([
        { type: "started", categoryId },
        { type: "finished", result: results[index] },
      ]);
    }
    expect(events).toHaveLength(14);
  });

  it("reports the three searches together", async () => {
    await run();

    const finished = events.flatMap((event) =>
      event.type === "finished" ? [event.result.categoryId] : [],
    );
    const first = finished.indexOf("modules");
    expect(finished.slice(first, first + 3)).toEqual([
      "modules",
      "downloads",
      "large",
    ]);
  });

  it("counts every path once", async () => {
    await fixture.file("Library/Caches/app/data", 3 * MiB);
    await fixture.file("Downloads/disk.iso", 3 * MiB);
    await fixture.file("Downloads/project/node_modules/data", 3 * MiB);
    await fixture.file("code/node_modules/data", 3 * MiB);
    await fixture.file("video.mov", 3 * MiB);

    const found = itemPaths(await run());

    expect(found.sort()).toEqual(
      [
        "Downloads/disk.iso",
        "Downloads/project",
        "Library/Caches/app",
        "code/node_modules",
        "video.mov",
      ].map((rel) => join(home, rel)),
    );
  });

  it("caps what it reports", async () => {
    for (let i = 0; i < 27; i++) await fixture.file(`Library/Logs/${i}`, MiB);

    expect(itemPaths(await run())).toHaveLength(25);
  });

  it("keeps a locked category from stopping the others", async () => {
    const logs = join(home, "Library/Logs");
    await mkdir(logs, { recursive: true });
    await chmod(logs, 0o000);
    try {
      const results = await run();

      expect(results.map((result) => result.status)).toEqual([
        "done",
        "failed",
        ...Array(5).fill("done"),
      ]);
    } finally {
      await chmod(logs, 0o755);
    }
  });

  it.each([
    ["before it starts", 0],
    ["while it starts", 1],
    ["between categories", 8],
    ["at the last event", 14],
  ])("rejects when aborted %s and stays silent", async (_, after) => {
    const controller = new AbortController();
    if (after === 0) controller.abort();

    const result = scan({
      home,
      now: NOW,
      signal: controller.signal,
      onEvent(event) {
        onEvent(event);
        if (events.length === after) controller.abort();
      },
    });

    await expect(result).rejects.toThrow(
      expect.objectContaining({ name: "AbortError" }),
    );
    expect(events).toHaveLength(after);
  });
});
