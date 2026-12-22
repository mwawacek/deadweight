import { chmod, mkdir, symlink, truncate, utimes } from "node:fs/promises";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collect } from "../src/collect.ts";
import type { CategoryId } from "../src/types.ts";
import { makeHome } from "./fixtures.ts";

const MiB = 1_048_576;
const DAY = 86_400_000;
/** Far enough ahead that everything just written counts as old. */
const NOW = Date.now() + 100 * DAY;

let fixture: Awaited<ReturnType<typeof makeHome>>;
let home: string;
let locked: string[];

beforeEach(async () => {
  fixture = await makeHome();
  home = fixture.home;
  locked = [];
});

afterEach(async () => {
  for (const path of locked) await chmod(path, 0o755);
  await fixture.cleanup();
});

async function lock(rel: string): Promise<string> {
  const path = join(home, rel);
  await mkdir(path, { recursive: true });
  await chmod(path, 0o000);
  locked.push(path);
  return path;
}

async function recent(rel: string): Promise<void> {
  const time = new Date(NOW - DAY);
  await utimes(join(home, rel), time, time);
}

async function run(categoryId: CategoryId, largeFileBytes?: number) {
  const result = await collect(categoryId, {
    home,
    now: NOW,
    ...(largeFileBytes === undefined ? {} : { largeFileBytes }),
  });
  if (result.status !== "done") throw new Error(`failed: ${result.code}`);
  return result;
}

async function paths(categoryId: CategoryId, largeFileBytes?: number) {
  const { items } = await run(categoryId, largeFileBytes);
  return items.map((item) => relative(home, item.path)).sort();
}

async function preselection(categoryId: CategoryId) {
  const { items } = await run(categoryId);
  return Object.fromEntries(
    items.map((item) => [relative(home, item.path), item.preselected]),
  );
}

describe("collect: locations", () => {
  it.each(["caches", "logs"] as const)(
    "%s: offers direct children of at least 1 MiB",
    async (categoryId) => {
      const dir = categoryId === "caches" ? "Library/Caches" : "Library/Logs";
      await fixture.file(`${dir}/big/data`, 2 * MiB);
      await fixture.file(`${dir}/file.log`, MiB);
      await fixture.file(`${dir}/small/data`, 1000);
      await fixture.file("Library/Other/big/data", 2 * MiB);

      const { items, unreadable } = await run(categoryId);

      expect(items.map((item) => item.path)).toEqual([
        join(home, dir, "big"),
        join(home, dir, "file.log"),
      ]);
      expect(items[0]).toMatchObject({
        categoryId,
        root: join(home, dir),
        incomplete: false,
        preselected: true,
      });
      expect(items[0]?.bytes).toBeGreaterThanOrEqual(2 * MiB);
      expect(items[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(items[0]?.identity.ino).toBeTypeOf("bigint");
      expect(unreadable).toEqual([]);
    },
  );

  it.each([
    ["com.apple.Safari", false],
    ["COM.APPLE.Music", false],
    ["JetBrains", false],
    ["jetbrains", false],
    ["pypoetry", false],
    ["PyPoetry", false],
    ["Google", false],
    ["google", false],
    ["com.spotify.client", true],
    ["com.google.Keystone", true],
    ["pip", true],
  ])("caches: offers %s, preselected: %s", async (name, preselected) => {
    await fixture.file(`Library/Caches/${name}/data`, MiB);

    expect(await preselection("caches")).toEqual({
      [`Library/Caches/${name}`]: preselected,
    });
  });

  it("xcode: children of two folders and the simulator cache itself", async () => {
    const xcode = "Library/Developer/Xcode";
    await fixture.file(`${xcode}/DerivedData/App/data`, MiB);
    await fixture.file(`${xcode}/iOS DeviceSupport/17.0/data`, MiB);
    await fixture.file("Library/Developer/CoreSimulator/Caches/x/data", MiB);
    await fixture.file(`${xcode}/Archives/old/data`, MiB);

    const { items } = await run("xcode");

    expect(
      items
        .map((item) => [
          relative(home, item.path),
          relative(home, item.root),
          item.preselected,
        ])
        .sort(),
    ).toEqual([
      [
        "Library/Developer/CoreSimulator/Caches",
        "Library/Developer/CoreSimulator/Caches",
        true,
      ],
      [`${xcode}/DerivedData/App`, `${xcode}/DerivedData`, true],
      [`${xcode}/iOS DeviceSupport/17.0`, `${xcode}/iOS DeviceSupport`, false],
    ]);
  });

  it("dev: fixed folders and children of .cache, not all preselected", async () => {
    const fixed = [
      ".npm/_cacache",
      "Library/pnpm/store",
      ".yarn/cache",
      ".yarn/berry/cache",
      ".bun/install/cache",
      ".gradle/caches",
      ".cocoapods/repos",
    ];
    for (const dir of fixed) await fixture.file(`${dir}/x/data`, MiB);
    await fixture.file(".cache/pip/data", MiB);
    await fixture.file(".npm/_logs/data", MiB);

    expect(await preselection("dev")).toEqual({
      ...Object.fromEntries(fixed.map((dir) => [dir, true])),
      "Library/pnpm/store": false,
      ".cache/pip": false,
    });
    const { items } = await run("dev");
    for (const item of items) {
      const inCache = item.path === join(home, ".cache/pip");
      expect(item.root).toBe(inCache ? join(home, ".cache") : item.path);
    }
  });

  it("keeps the largest items, ties by path", async () => {
    for (let i = 0; i < 45; i++) {
      await fixture.file(`Library/Caches/c${100 + i}`, MiB);
    }
    await fixture.file("Library/Caches/zzz", 2 * MiB);

    const { items } = await run("caches");

    expect(items).toHaveLength(40);
    expect(items[0]?.path).toBe(join(home, "Library/Caches/zzz"));
    expect(items[1]?.path).toBe(join(home, "Library/Caches/c100"));
    expect(items[39]?.path).toBe(join(home, "Library/Caches/c138"));
  });

  it.each([
    ["logs", "Library/Logs", 25],
    ["xcode", "Library/Developer/Xcode/DerivedData", 30],
    ["xcode", "Library/Developer/Xcode/iOS DeviceSupport", 20],
    ["dev", ".cache", 55],
    // Capped only once the overlaps are gone.
    ["downloads", "Downloads", 55],
  ] as const)("%s: keeps at most %s: %i", async (categoryId, dir, limit) => {
    for (let i = 0; i < 55; i++) await fixture.file(`${dir}/${i}`, MiB);

    expect((await run(categoryId)).items).toHaveLength(limit);
  });

  it("xcode: caps each folder on its own", async () => {
    const xcode = "Library/Developer/Xcode";
    for (let i = 0; i < 31; i++) {
      await fixture.file(`${xcode}/DerivedData/${i}`, 2 * MiB);
      await fixture.file(`${xcode}/iOS DeviceSupport/${i}`, MiB);
    }
    await fixture.file("Library/Developer/CoreSimulator/Caches/data", MiB);

    expect((await run("xcode")).items).toHaveLength(30 + 20 + 1);
  });
});

describe("collect: downloads", () => {
  it("offers old, visible direct children only", async () => {
    await fixture.file("Downloads/old.zip", MiB);
    await fixture.file("Downloads/folder/inner", MiB);
    await fixture.file("Downloads/new.zip", MiB);
    await recent("Downloads/new.zip");
    await fixture.file("Downloads/.hidden", MiB);
    await fixture.file("Downloads/tiny", 10);

    expect(await preselection("downloads")).toEqual({
      "Downloads/folder": false,
      "Downloads/old.zip": false,
    });
  });
});

describe("collect: modules", () => {
  it("finds old node_modules down to depth 6, but not nested ones", async () => {
    await fixture.file("code/app/node_modules/dep/data", MiB);
    await fixture.file("code/app/node_modules/dep/node_modules/x/data", MiB);
    await fixture.file("a/b/c/d/e/node_modules/data", MiB);
    await fixture.file("f/g/h/i/j/k/node_modules/data", MiB);
    await fixture.file("active/node_modules/data", MiB);
    await fixture.file("active/index.ts", 1);
    await recent("active/index.ts");
    await fixture.file("tiny/node_modules/data", 10);

    expect(await preselection("modules")).toEqual({
      "a/b/c/d/e/node_modules": false,
      "code/app/node_modules": false,
    });
    const { items } = await run("modules");
    expect(items.every((item) => item.root === home)).toBe(true);
  });

  it("skips Library, hidden entries, packages and links", async () => {
    for (const dir of ["Library/x", ".hidden", "X.app", "P.photoslibrary"]) {
      await fixture.file(`${dir}/node_modules/data`, MiB);
    }
    await fixture.file("Library/linked/node_modules/data", MiB);
    await symlink(join(home, "Library/linked"), join(home, "link"));
    await fixture.file("work/Library/node_modules/data", MiB);

    expect(await paths("modules")).toEqual(["work/Library/node_modules"]);
  });
});

describe("collect: large", () => {
  it("finds files whose allocated size exceeds the limit", async () => {
    await fixture.file("deep/a/b/c/d/e/f/g/video.mov", 3 * MiB);
    await fixture.file("exact", 2 * MiB);
    await fixture.file("small", MiB);
    for (const dir of [
      "Library",
      ".hidden",
      "X.app",
      "P.photoslibrary",
      "code/node_modules",
    ]) {
      await fixture.file(`${dir}/big`, 3 * MiB);
    }
    await fixture.file(".big", 3 * MiB);
    await symlink(join(home, "Library/big"), join(home, "link"));

    const { items } = await run("large", 2 * MiB);

    expect(items.map((item) => relative(home, item.path))).toEqual([
      "deep/a/b/c/d/e/f/g/video.mov",
    ]);
    expect(items[0]).toMatchObject({
      root: home,
      preselected: false,
      incomplete: false,
    });
  });

  it("ignores a long file that occupies no blocks", async () => {
    const sparse = await fixture.file("sparse.img", 0);
    await truncate(sparse, 501_000_000);

    expect(await paths("large")).toEqual([]);
  });
});

describe("collect: missing, linked and locked folders", () => {
  it.each([
    "caches",
    "logs",
    "xcode",
    "dev",
    "modules",
    "downloads",
    "large",
  ] as const)("%s: an empty home has nothing", async (categoryId) => {
    expect(await run(categoryId)).toEqual({
      status: "done",
      categoryId,
      items: [],
      unreadable: [],
    });
  });

  it("treats a linked location, or one reached through a link, as empty", async () => {
    await fixture.file("elsewhere/_cacache/data", MiB);
    await fixture.file("elsewhere/pip/data", MiB);
    await symlink(join(home, "elsewhere"), join(home, ".npm"));
    await symlink(join(home, "elsewhere"), join(home, ".cache"));

    expect(await paths("dev")).toEqual([]);
  });

  it("skips linked children", async () => {
    await fixture.file("elsewhere/data", MiB);
    await mkdir(join(home, "Library/Caches"), { recursive: true });
    await symlink(join(home, "elsewhere"), join(home, "Library/Caches/link"));

    expect(await paths("caches")).toEqual([]);
  });

  it.each([
    ["caches", "Library/Caches"],
    ["downloads", "Downloads"],
    ["dev", ".npm/_cacache"],
  ] as const)("%s: fails if %s is locked", async (categoryId, rel) => {
    const path = await lock(rel);

    expect(await collect(categoryId, { home, now: NOW })).toEqual({
      status: "failed",
      categoryId,
      code: "access-denied",
      path,
    });
  });

  it.each([
    ["xcode", "Library/Developer/Xcode/DerivedData"],
    ["dev", ".npm/_cacache"],
    ["dev", ".cache"],
  ] as const)("%s: a locked %s leaves the other folders", async (id, rel) => {
    await fixture.file("Library/Developer/CoreSimulator/Caches/data", MiB);
    await fixture.file(".gradle/caches/data", MiB);
    const path = await lock(rel);

    const result = await run(id);

    expect(result.items).toHaveLength(1);
    expect(result.unreadable).toEqual([path]);
  });

  it("xcode: a locked parent folder leaves the other folders", async () => {
    await fixture.file("Library/Developer/CoreSimulator/Caches/data", MiB);
    const xcode = await lock("Library/Developer/Xcode");

    const result = await run("xcode");

    expect(result.items).toHaveLength(1);
    expect(result.unreadable).toEqual([
      join(xcode, "DerivedData"),
      join(xcode, "iOS DeviceSupport"),
    ]);
  });

  it("reports a locked child and keeps measured, incomplete ones", async () => {
    const hidden = await lock("Library/Caches/closed");
    await fixture.file("Library/Caches/partly/data", MiB);
    await lock("Library/Caches/partly/closed");
    await fixture.file("Library/Caches/little/data", 10);
    await lock("Library/Caches/little/closed");

    const { items, unreadable } = await run("caches");

    expect(items).toMatchObject([
      { path: join(home, "Library/Caches/partly"), incomplete: true },
    ]);
    expect(unreadable).toEqual([hidden, join(home, "Library/Caches/little")]);
  });

  it("modules: a locked node_modules leaves the other projects", async () => {
    await fixture.file("good/node_modules/data", MiB);
    const path = await lock("bad/node_modules");

    const result = await run("modules");

    expect(result.items.map((item) => item.path)).toEqual([
      join(home, "good/node_modules"),
    ]);
    expect(result.unreadable).toEqual([path]);
  });

  it.each(["modules", "large"] as const)(
    "%s: names locked folders in the home folder",
    async (categoryId) => {
      const path = await lock("Documents");

      expect(await run(categoryId)).toMatchObject({ unreadable: [path] });
    },
  );

  it.each(["modules", "large"] as const)(
    "%s: fails if the home folder is locked",
    async (categoryId) => {
      await chmod(home, 0o000);
      locked.push(home);

      expect(await collect(categoryId, { home, now: NOW })).toEqual({
        status: "failed",
        categoryId,
        code: "access-denied",
        path: home,
      });
    },
  );

  it.each(["caches", "large"] as const)(
    "%s: rejects once aborted",
    async (categoryId) => {
      const signal = AbortSignal.abort();

      await expect(
        collect(categoryId, { home, now: NOW, signal }),
      ).rejects.toThrow(expect.objectContaining({ name: "AbortError" }));
    },
  );
});
