import type * as FsPromises from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { measure } from "../src/measure.ts";
import { makeHome } from "./fixtures.ts";

// Real files throughout; the hooks only let a test act at an exact moment
// that would otherwise depend on timing.
const hooks = vi.hoisted(() => ({
  afterReaddir: async (_path: string): Promise<void> => {},
  afterLstat: async (_path: string): Promise<void> => {},
  lstatError: (_path: string): string | undefined => undefined,
  otherDevice: (_path: string): boolean => false,
  running: 0,
  peak: 0,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>();
  async function counted<T>(call: () => Promise<T>): Promise<T> {
    hooks.peak = Math.max(hooks.peak, ++hooks.running);
    try {
      return await call();
    } finally {
      hooks.running--;
    }
  }
  return {
    ...fs,
    readdir: (path: string) =>
      counted(async () => {
        const names = await fs.readdir(path);
        await hooks.afterReaddir(path);
        return names;
      }),
    lstat: (path: string) =>
      counted(async () => {
        const code = hooks.lstatError(path);
        if (code) throw Object.assign(new Error(code), { code });
        const stats = await fs.lstat(path, { bigint: true });
        if (hooks.otherDevice(path)) stats.dev += 1n;
        await hooks.afterLstat(path);
        return stats;
      }),
  };
});

const MiB = 1_048_576;

let fixture: Awaited<ReturnType<typeof makeHome>>;
let tree: string;

beforeEach(async () => {
  fixture = await makeHome();
  tree = join(fixture.home, "tree");
  hooks.afterReaddir = async () => {};
  hooks.afterLstat = async () => {};
  hooks.lstatError = () => undefined;
  hooks.otherDevice = () => false;
  hooks.peak = 0;
});

afterEach(async () => {
  await fixture.cleanup();
});

describe("measure under adverse conditions", () => {
  it("ignores files and folders deleted while it runs", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    await fixture.file("tree/keep.bin", MiB);
    const file = await fixture.file("tree/gone.bin", MiB);
    const folder = dirname(await fixture.file("tree/gone-folder/a.bin", MiB));
    const replaced = dirname(await fixture.file("tree/replaced/a.bin", MiB));
    hooks.afterReaddir = async (path) => {
      if (path !== tree) return;
      // Listed already, not yet inspected.
      await rm(file);
      await rm(folder, { recursive: true });
      await rm(replaced, { recursive: true });
      await fixture.file("tree/replaced", 0);
    };

    const result = await measure(tree, {});

    expect(result).toMatchObject({ bytes: MiB, incomplete: false });
  });

  it("ignores a folder that vanishes before it is listed", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    await fixture.file("tree/keep.bin", MiB);
    const folder = dirname(await fixture.file("tree/sub/a.bin", MiB));
    hooks.afterLstat = async (path) => {
      if (path === folder) await rm(folder, { recursive: true });
    };

    expect(await measure(tree, {})).toMatchObject({
      bytes: MiB,
      incomplete: false,
    });
  });

  it("marks unexpected errors below the path as incomplete", async () => {
    await fixture.file("tree/a.bin", MiB);
    const broken = await fixture.file("tree/b.bin", MiB);
    hooks.lstatError = (path) => (path === broken ? "ENAMETOOLONG" : undefined);

    expect(await measure(tree, {})).toMatchObject({
      bytes: MiB,
      incomplete: true,
    });
  });

  it("does not count or enter other volumes", async () => {
    await fixture.file("tree/a.bin", MiB);
    const mount = dirname(await fixture.file("tree/mount/b.bin", MiB));
    const listed: string[] = [];
    hooks.otherDevice = (path) => path === mount;
    hooks.afterReaddir = async (path) => {
      listed.push(path);
    };

    expect(await measure(tree, {})).toMatchObject({
      bytes: MiB,
      incomplete: false,
    });
    expect(listed).toEqual([tree]);
  });

  it("stops when aborted while running", async () => {
    await fixture.file("tree/sub/a.bin", 1);
    const controller = new AbortController();
    hooks.afterReaddir = async () => controller.abort();

    await expect(
      measure(tree, { signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("rejects when aborted during its very last call", async () => {
    const last = await fixture.file("tree/a.bin", 1);
    const controller = new AbortController();
    hooks.afterLstat = async (path) => {
      if (path === last) controller.abort();
    };

    await expect(
      measure(tree, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects when aborted while finding the path missing", async () => {
    const controller = new AbortController();
    hooks.lstatError = () => {
      controller.abort();
      return "ENOENT";
    };

    await expect(
      measure(tree, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("keeps at most 32 file system calls running across parallel calls", async () => {
    await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        fixture.file(`tree/d${i % 4}/f${i}`, 1),
      ),
    );

    await Promise.all(Array.from({ length: 4 }, () => measure(tree, {})));

    expect(hooks.peak).toBe(32);
  });
});
