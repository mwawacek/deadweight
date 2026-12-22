import type * as FsPromises from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStaleDownload, isStaleProject } from "../src/age.ts";
import { makeHome } from "./fixtures.ts";

// Real files throughout; the hooks only let a test act at an exact moment
// or fake what a temp folder cannot produce.
const hooks = vi.hoisted(() => ({
  afterReaddir: async (_path: string): Promise<void> => {},
  afterLstat: async (_path: string): Promise<void> => {},
  lstatError: (_path: string): string | undefined => undefined,
  otherDevice: (_path: string): boolean => false,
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
    lstat: async (path: string) => {
      const code = hooks.lstatError(path);
      if (code) throw Object.assign(new Error(code), { code });
      const stats = await fs.lstat(path, { bigint: true });
      if (hooks.otherDevice(path)) stats.dev += 1n;
      await hooks.afterLstat(path);
      return stats;
    },
  };
});

const DAY = 86_400_000;
const later = Date.now() + 100 * DAY;

let fixture: Awaited<ReturnType<typeof makeHome>>;
let folder: string;

beforeEach(async () => {
  fixture = await makeHome();
  folder = join(fixture.home, "app");
  hooks.afterReaddir = async () => {};
  hooks.afterLstat = async () => {};
  hooks.lstatError = () => undefined;
  hooks.otherDevice = () => false;
});

afterEach(async () => {
  await fixture.cleanup();
});

// `later` makes everything just written old enough for both checks.
const checks = [
  [
    "isStaleProject",
    (signal?: AbortSignal) =>
      isStaleProject(join(folder, "node_modules"), fixture.home, later, signal),
  ],
  [
    "isStaleDownload",
    (signal?: AbortSignal) => isStaleDownload(folder, later, signal),
  ],
] as const;

describe.each(checks)("%s under adverse conditions", (_name, check) => {
  beforeEach(async () => {
    await fixture.file("app/node_modules/a.js", 1);
    await fixture.file("app/sub/b.bin", 1);
  });

  it("ignores entries deleted while it runs", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    hooks.afterReaddir = async (path) => {
      if (path === folder) await rm(join(folder, "sub"), { recursive: true });
    };

    expect(await check()).toBe(true);
  });

  it("is false when the checked folder vanishes", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    hooks.afterLstat = async (path) => {
      if (path === folder) await rm(folder, { recursive: true });
    };

    expect(await check()).toBe(false);
  });

  it("is false when the checked folder vanishes after it is listed", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    hooks.afterReaddir = async (path) => {
      if (path === folder) await rm(folder, { recursive: true });
    };

    expect(await check()).toBe(false);
  });

  it("is false when a folder turns into a file while it runs", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    const sub = join(folder, "sub");
    hooks.afterLstat = async (path) => {
      if (path !== sub) return;
      await rm(sub, { recursive: true });
      await fixture.file("app/sub", 0);
    };

    expect(await check()).toBe(false);
  });

  it("is false when an entry cannot be inspected", async () => {
    hooks.lstatError = (path) =>
      path === join(folder, "sub/b.bin") ? "EIO" : undefined;

    expect(await check()).toBe(false);
  });

  it("is false for another volume, without entering it", async () => {
    const mount = dirname(await fixture.file("app/mount/c.bin", 1));
    const listed: string[] = [];
    hooks.otherDevice = (path) => path === mount;
    hooks.afterReaddir = async (path) => {
      listed.push(path);
    };

    expect(await check()).toBe(false);
    expect(listed).not.toContain(mount);
  });

  it("rejects when aborted during the last file system call", async () => {
    const calls: string[] = [];
    const record = async (path: string) => {
      calls.push(path);
    };
    hooks.afterLstat = record;
    hooks.afterReaddir = record;
    await check();
    const total = calls.length;

    const controller = new AbortController();
    let count = 0;
    const abortAtLast = async () => {
      if (++count === total) controller.abort();
    };
    hooks.afterLstat = abortAtLast;
    hooks.afterReaddir = abortAtLast;

    await expect(check(controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(count).toBe(total);
  });
});

describe("stopping early", () => {
  it("does not look further once something is newer", async () => {
    await fixture.file("app/a/b/c.bin", 1);
    // Newer than the cutoff, found before any subfolder is opened.
    await fixture.file("app/new.bin", 1, -200);
    const listed: string[] = [];
    hooks.afterReaddir = async (path) => {
      listed.push(path);
    };

    expect(await isStaleDownload(folder, later)).toBe(false);
    expect(listed).toEqual([folder]);
  });
});

describe("isStaleDownload across volumes", () => {
  it("is false for a mounted volume", async () => {
    await fixture.file("app/sub/b.bin", 1);
    // Everything on a volume reports that volume's device, not just its root.
    hooks.otherDevice = (path) =>
      path === folder || path.startsWith(`${folder}/`);

    expect(await isStaleDownload(folder, later)).toBe(false);
  });
});

describe("isStaleProject with node_modules deleted while it runs", () => {
  it("is false", async () => {
    const { rm } = await vi.importActual<typeof FsPromises>("node:fs/promises");
    const nodeModules = dirname(await fixture.file("app/node_modules/a.js", 1));
    hooks.afterReaddir = async (path) => {
      if (path === folder) await rm(nodeModules, { recursive: true });
    };

    expect(await isStaleProject(nodeModules, fixture.home, later)).toBe(false);
  });
});

describe("isStaleProject across volumes", () => {
  it("is false when node_modules is a mount point", async () => {
    const nodeModules = dirname(await fixture.file("app/node_modules/a.js", 1));
    hooks.otherDevice = (path) => path === nodeModules;

    expect(await isStaleProject(nodeModules, fixture.home, later)).toBe(false);
  });
});
