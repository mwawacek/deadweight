import type * as FsPromises from "node:fs/promises";
import { lstat, rename, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanItem } from "../src/types.ts";
import { verifyItem } from "../src/verify.ts";
import { makeHome } from "./fixtures.ts";

// Real files throughout; the hook only lets a test act in the middle of a check.
const hooks = vi.hoisted(() => ({
  afterRealpath: async (_path: string): Promise<void> => {},
  afterReaddir: async (_path: string): Promise<void> => {},
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>();
  return {
    ...fs,
    readdir: async (path: string) => {
      const names = await fs.readdir(path);
      await hooks.afterReaddir(path);
      return names;
    },
    realpath: async (path: string) => {
      const resolved = await fs.realpath(path);
      await hooks.afterRealpath(path);
      return resolved;
    },
  };
});

let fixture: Awaited<ReturnType<typeof makeHome>>;
let item: ScanItem;

beforeEach(async () => {
  fixture = await makeHome();
  const path = await fixture.file("Library/Caches/data", 10);
  const { dev, ino } = await lstat(path, { bigint: true });
  item = {
    id: "id",
    categoryId: "caches",
    path,
    root: dirname(path),
    bytes: 1,
    incomplete: false,
    preselected: true,
    identity: { dev, ino },
  };
});

afterEach(async () => {
  hooks.afterRealpath = async () => {};
  hooks.afterReaddir = async () => {};
  await fixture.cleanup();
});

const verify = (item: ScanItem, signal?: AbortSignal) =>
  verifyItem(item, {
    now: Date.now() + 100 * 86_400_000,
    ...(signal && { signal }),
  });

function onceResolved(swap: () => Promise<unknown>): void {
  hooks.afterRealpath = async (path) => {
    if (path === item.path) await swap();
  };
}

it("notices a new file put in place while the location is checked", async () => {
  onceResolved(async () => {
    await rename(item.path, join(fixture.home, "aside"));
    await fixture.file("Library/Caches/data", 10);
  });
  expect(await verify(item)).toEqual({ ok: false, code: "changed" });
});

it("notices a link put in place while the location is checked", async () => {
  onceResolved(async () => {
    await rename(item.path, join(fixture.home, "aside"));
    await symlink(join(fixture.home, "aside"), item.path);
  });
  expect(await verify(item)).toEqual({ ok: false, code: "symlink" });
});

describe("while the age is checked", () => {
  let project: string;

  beforeEach(async () => {
    project = join(fixture.home, "code/app");
    await fixture.file("code/app/src/index.ts", 10);
    await fixture.file("code/app/node_modules/dep/index.js", 10);
    const path = join(project, "node_modules");
    const { dev, ino } = await lstat(path, { bigint: true });
    item = {
      ...item,
      categoryId: "modules",
      path,
      root: fixture.home,
      identity: { dev, ino },
    };
  });

  it("still compares the item last of all", async () => {
    let resolved = 0;
    hooks.afterRealpath = async (path) => {
      // The second time is after the age.
      if (path !== item.path || ++resolved < 2) return;
      await rename(item.path, join(fixture.home, "aside"));
      await fixture.file("code/app/node_modules/new.js", 10);
    };
    expect(await verify(item)).toEqual({ ok: false, code: "changed" });
  });

  it("notices that a folder above moved out", async () => {
    const outside = await makeHome();
    try {
      hooks.afterReaddir = async (path) => {
        if (path !== join(project, "src")) return;
        await rename(join(fixture.home, "code"), join(outside.home, "code"));
        await symlink(join(outside.home, "code"), join(fixture.home, "code"));
      };
      expect(await verify(item)).toEqual({ ok: false, code: "outside-root" });
    } finally {
      await outside.cleanup();
    }
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    const listed: string[] = [];
    hooks.afterReaddir = async (path) => {
      listed.push(path);
      controller.abort();
    };
    await expect(verify(item, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(listed).toEqual([project]);
  });
});
