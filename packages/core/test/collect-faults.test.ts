import type * as FsPromises from "node:fs/promises";
import { join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/collect.ts";
import { makeHome } from "./fixtures.ts";

// A second volume cannot be mounted in a test, so lstat reports one.
const mounted = vi.hoisted(() => ({ path: "" }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>();
  return {
    ...fs,
    lstat: async (path: string) => {
      const stats = await fs.lstat(path, { bigint: true });
      if (path === mounted.path || path.startsWith(mounted.path + sep)) {
        stats.dev += 1n;
      }
      return stats;
    },
  };
});

const MiB = 1_048_576;

let fixture: Awaited<ReturnType<typeof makeHome>>;

beforeEach(async () => {
  fixture = await makeHome();
  mounted.path = join(fixture.home, "no-volume");
});

afterEach(async () => {
  await fixture.cleanup();
});

describe("collect on other volumes", () => {
  it.each([
    ["caches", "Library/Caches/disk/data", "Library/Caches/disk"],
    ["caches", "Library/Caches/disk/data", "Library/Caches"],
    ["dev", ".npm/_cacache/data", ".npm"],
    ["modules", "disk/app/node_modules/data", "disk"],
    ["large", "disk/data", "disk"],
  ] as const)("%s: ignores %s behind the mount %s", async (id, file, at) => {
    await fixture.file(file, 3 * MiB);
    mounted.path = join(fixture.home, at);

    const result = await collect(id, {
      home: fixture.home,
      now: Date.now() + 100 * 86_400_000,
      largeFileBytes: 2 * MiB,
    });

    expect(result).toMatchObject({ status: "done", items: [] });
  });
});
