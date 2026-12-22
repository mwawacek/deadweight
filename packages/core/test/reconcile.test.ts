import { describe, expect, it } from "vitest";
import { reconcile } from "../src/reconcile.ts";
import type { CategoryId, CategoryResult, ScanItem } from "../src/types.ts";

function item(categoryId: CategoryId, path: string, bytes = 1): ScanItem {
  return {
    id: `${categoryId}:${path}`,
    categoryId,
    path,
    root: "/home",
    bytes,
    incomplete: false,
    preselected: false,
    identity: { dev: 1n, ino: 1n },
  };
}

function done(categoryId: CategoryId, ...items: ScanItem[]): CategoryResult {
  return { status: "done", categoryId, items, unreadable: [] };
}

function paths(results: CategoryResult[]): string[][] {
  return results.map((result) =>
    result.status === "done" ? result.items.map((entry) => entry.path) : [],
  );
}

describe("reconcile", () => {
  it("gives a path found twice to the earlier category", () => {
    const results = reconcile([
      done("large", item("large", "/home/Downloads/a.iso")),
      done("downloads", item("downloads", "/home/Downloads/a.iso")),
    ]);

    expect(paths(results)).toEqual([[], ["/home/Downloads/a.iso"]]);
  });

  it("keeps only the outer item, across and within categories", () => {
    const results = reconcile([
      done(
        "modules",
        item("modules", "/home/Downloads/app/node_modules"),
        item("modules", "/home/code/node_modules"),
        item("modules", "/home/code/node_modules/a/b/node_modules"),
      ),
      done("downloads", item("downloads", "/home/Downloads/app")),
      done("large", item("large", "/home/Downloads/app/deep/video.mov")),
    ]);

    expect(paths(results)).toEqual([
      ["/home/code/node_modules"],
      ["/home/Downloads/app"],
      [],
    ]);
  });

  it("compares whole path segments", () => {
    const results = reconcile([
      done("large", item("large", "/a/foo"), item("large", "/a/foobar")),
    ]);

    expect(paths(results)).toEqual([["/a/foo", "/a/foobar"]]);
  });

  it("sorts by size, then path", () => {
    const results = reconcile([
      done(
        "large",
        item("large", "/b", 2),
        item("large", "/c", 3),
        item("large", "/a", 2),
      ),
    ]);

    expect(paths(results)).toEqual([["/c", "/a", "/b"]]);
  });

  it.each([
    ["modules", 40],
    ["downloads", 50],
    ["large", 40],
  ] as const)("caps %s at %i items", (categoryId, limit) => {
    const items = Array.from({ length: 60 }, (_, i) =>
      item(categoryId, `/x/${i}`, i),
    );

    const [kept = []] = paths(reconcile([done(categoryId, ...items)]));

    expect(kept).toHaveLength(limit);
    expect(kept[0]).toBe("/x/59");
  });

  it("caps only after overlaps are resolved", () => {
    const large = Array.from({ length: 41 }, (_, i) =>
      item("large", `/x/${i}`, 100 - i),
    );

    const [kept = []] = paths(
      reconcile([
        done("large", ...large),
        done("downloads", item("downloads", "/x/0")),
      ]),
    );

    expect(kept).toHaveLength(40);
    expect(kept).toContain("/x/40");
  });

  it("leaves failed categories and unreadable folders unchanged", () => {
    const failed: CategoryResult = {
      status: "failed",
      categoryId: "logs",
      code: "access-denied",
      path: "/home/Library/Logs",
    };
    const partly: CategoryResult = {
      status: "done",
      categoryId: "large",
      items: [],
      unreadable: ["/home/Documents"],
    };

    expect(reconcile([failed, partly])).toEqual([failed, partly]);
  });
});
