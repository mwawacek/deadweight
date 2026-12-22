import { CATEGORY_IDS, type CategoryId } from "@deadweight/core/types";
import { describe, expect, it } from "vitest";
import {
  type Action,
  type AppState,
  finishedCount,
  initialState,
  reduce,
  scanFailure,
  selection,
  summarizeTrash,
} from "../src/renderer/src/state.ts";
import type { ItemView, ScanUpdate } from "../src/shared/contract.ts";

const item = (id: string, bytes: number, preselected = true): ItemView => ({
  id,
  name: id,
  displayPath: `~/${id}`,
  bytes,
  incomplete: false,
  preselected,
});

type FailureCode = "access-denied" | "unknown";

const finished = (
  categoryId: CategoryId,
  items: ItemView[],
  scanId = "scan",
): Action => ({
  type: "scan-update",
  update: {
    scanId,
    type: "finished",
    category: { status: "done", categoryId, items, unreadable: [] },
  },
});

const run = (actions: Action[], from: AppState = initialState) =>
  actions.reduce(reduce, from);

const scanned = run([
  { type: "scan-started", scanId: "scan" },
  finished("caches", [item("a", 10), item("b", 20), item("c", 40, false)]),
  finished("large", [item("d", 80, false)]),
]);

const idsOf = (state: AppState, categoryId: CategoryId) => {
  const category = state.categories[categoryId];
  return category.status === "done" ? category.items.map(({ id }) => id) : [];
};

describe("scanning", () => {
  it("measures every category until its result is there", () => {
    expect(scanned.scanning).toBe(true);
    expect(scanned.categories.logs.status).toBe("scanning");
    expect(finishedCount(scanned)).toBe(2);
    const done = run(
      [{ type: "scan-update", update: { scanId: "scan", type: "completed" } }],
      scanned,
    );
    expect(done.scanning).toBe(false);
  });

  it.each<ScanUpdate>([
    { scanId: "old", type: "started", categoryId: "caches" },
    {
      scanId: "old",
      type: "finished",
      category: {
        status: "done",
        categoryId: "caches",
        items: [],
        unreadable: [],
      },
    },
    { scanId: "old", type: "completed" },
  ])("ignores $type of another scan", (update) => {
    expect(reduce(scanned, { type: "scan-update", update })).toBe(scanned);
  });

  it("ignores updates before the first scan", () => {
    expect(reduce(initialState, finished("caches", [item("a", 1)]))).toBe(
      initialState,
    );
  });

  it("keeps failed categories with their reason", () => {
    const state = run(
      [
        {
          type: "scan-update",
          update: {
            scanId: "scan",
            type: "finished",
            category: {
              status: "failed",
              categoryId: "downloads",
              code: "access-denied",
              path: "~/Downloads",
            },
          },
        },
      ],
      scanned,
    );
    expect(state.categories.downloads).toMatchObject({
      status: "failed",
      code: "access-denied",
    });
    expect(finishedCount(state)).toBe(3);
  });

  describe("when every category failed", () => {
    const fail = (codeOf: (categoryId: CategoryId) => FailureCode) =>
      CATEGORY_IDS.map(
        (categoryId): Action => ({
          type: "scan-update",
          update: {
            scanId: "scan",
            type: "finished",
            category: {
              status: "failed",
              categoryId,
              code: codeOf(categoryId),
              path: "~/Library",
            },
          },
        }),
      );
    const completed: Action = {
      type: "scan-update",
      update: { scanId: "scan", type: "completed" },
    };

    it("asks for access only if that is what was missing everywhere", () => {
      const locked = fail(() => "access-denied");
      expect(scanFailure(run([...locked, completed], scanned))).toBe("locked");
      const mixed = fail((id) => (id === "logs" ? "unknown" : "access-denied"));
      expect(scanFailure(run([...mixed, completed], scanned))).toBe("error");
    });

    it("waits for the end of the scan", () => {
      const locked = fail(() => "access-denied");
      expect(scanFailure(run(locked, scanned))).toBeNull();
    });

    it("says nothing if there is any result, or no scan yet", () => {
      expect(scanFailure(run([completed], scanned))).toBeNull();
      expect(scanFailure(initialState)).toBeNull();
    });
  });

  it("forgets the previous results", () => {
    const again = run([{ type: "scan-started", scanId: "next" }], scanned);
    expect(idsOf(again, "caches")).toEqual([]);
    expect(selection(again)).toMatchObject({ ids: [], bytes: 0 });
  });
});

describe("selecting", () => {
  it("starts with the preselected items", () => {
    expect(selection(scanned)).toMatchObject({ ids: ["a", "b"], bytes: 30 });
  });

  it("adds up the selected items of each category", () => {
    expect(selection(scanned).categories).toEqual([
      { id: "caches", count: 2, bytes: 30 },
    ]);
    const state = reduce(scanned, { type: "toggle-item", itemId: "d" });
    expect(selection(state).categories).toEqual([
      { id: "caches", count: 2, bytes: 30 },
      { id: "large", count: 1, bytes: 80 },
    ]);
  });

  it("toggles one item", () => {
    const state = run(
      [
        { type: "toggle-item", itemId: "a" },
        { type: "toggle-item", itemId: "d" },
      ],
      scanned,
    );
    expect(selection(state)).toMatchObject({ ids: ["b", "d"], bytes: 100 });
  });

  it("knows whether a selected size is only a minimum", () => {
    const partial = { ...item("p", 5), incomplete: true };
    const state = reduce(scanned, finished("logs", [partial]));
    expect(selection(state).incomplete).toBe(true);
    const without = reduce(state, { type: "toggle-item", itemId: "p" });
    expect(selection(without).incomplete).toBe(false);
  });

  it("selects all of a category, then none", () => {
    const toggle: Action = { type: "toggle-category", categoryId: "caches" };
    const all = reduce(scanned, toggle);
    expect(selection(all).ids).toEqual(["a", "b", "c"]);
    expect(selection(reduce(all, toggle)).ids).toEqual([]);
  });
});

describe("moving to the Trash", () => {
  const outcomes = [
    { itemId: "a", ok: true },
    { itemId: "b", ok: false, code: "changed" },
  ] as const;

  it("drops what moved and keeps what failed with its reason", () => {
    const moving = reduce(scanned, {
      type: "trash-started",
      itemIds: ["a", "b"],
    });
    expect(moving.movingCount).toBe(2);
    const state = reduce(moving, {
      type: "trash-finished",
      outcomes: [...outcomes],
    });
    expect(state.movingCount).toBe(0);
    expect(state.categories.caches).toMatchObject({
      items: [
        { id: "b", failure: "changed", selected: false },
        { id: "c", failure: null },
      ],
    });
  });

  it("keeps the confirmed count when a category finishes meanwhile", () => {
    const moving = run(
      [
        { type: "trash-started", itemIds: ["a", "b"] },
        finished("logs", [item("e", 5), item("f", 5)]),
      ],
      scanned,
    );
    expect(moving.movingCount).toBe(2);
    const state = reduce(moving, {
      type: "trash-finished",
      outcomes: [...outcomes],
    });
    expect(state.movingCount).toBe(0);
    expect(selection(state).ids).toEqual(["e", "f"]);
  });

  it("tells an emptied category from one without finds", () => {
    const state = run(
      [
        finished("logs", []),
        { type: "trash-started", itemIds: ["d"] },
        { type: "trash-finished", outcomes: [{ itemId: "d", ok: true }] },
      ],
      scanned,
    );
    expect(state.categories.large).toMatchObject({ items: [], emptied: true });
    expect(state.categories.logs).toMatchObject({ items: [], emptied: false });
    expect(state.categories.caches).toMatchObject({ emptied: false });
  });

  it("changes neither items nor selection while moving", () => {
    const moving = reduce(scanned, {
      type: "trash-started",
      itemIds: ["a", "b"],
    });
    expect(reduce(moving, { type: "toggle-item", itemId: "a" })).toBe(moving);
    expect(
      reduce(moving, { type: "toggle-category", categoryId: "caches" }),
    ).toBe(moving);
  });

  it("drops an old reason once the item is tried again", () => {
    const failed = reduce(scanned, {
      type: "trash-finished",
      outcomes: [...outcomes],
    });
    const again = run(
      [
        { type: "toggle-item", itemId: "b" },
        { type: "trash-started", itemIds: ["a", "b"] },
      ],
      failed,
    );
    expect(again.categories.caches).toMatchObject({
      items: [{ id: "b", failure: null }, { id: "c" }],
    });
  });

  it("sums up the outcomes", () => {
    expect(summarizeTrash(scanned, [...outcomes])).toEqual({
      moved: 1,
      bytes: 10,
      failed: 1,
      failedCategories: ["caches"],
    });
  });
});
