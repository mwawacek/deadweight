import {
  chmod,
  lstat,
  lutimes,
  mkdir,
  readdir,
  symlink,
  utimes,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isStaleDownload, isStaleProject } from "../src/age.ts";
import { makeHome } from "./fixtures.ts";

const DAY = 86_400_000;
/** Whole seconds, so file times land exactly on the values set here. */
const NOW = Math.floor(Date.now() / 1000) * 1000;

let fixture: Awaited<ReturnType<typeof makeHome>>;
let home: string;

beforeEach(async () => {
  fixture = await makeHome();
  home = fixture.home;
});

afterEach(async () => {
  await fixture.cleanup();
});

async function setAge(path: string, days: number): Promise<void> {
  const time = new Date(NOW - days * DAY);
  await lutimes(path, time, time);
}

/** Bottom up, without following symlinks. */
async function setAgeDeep(path: string, days: number): Promise<void> {
  if ((await lstat(path)).isDirectory()) {
    for (const name of await readdir(path)) {
      await setAgeDeep(join(path, name), days);
    }
  }
  await setAge(path, days);
}

describe("isStaleProject", () => {
  let project: string;
  let nodeModules: string;

  beforeEach(async () => {
    project = join(home, "code/app");
    nodeModules = join(project, "node_modules");
    await fixture.file("code/app/package.json", 1);
    await fixture.file("code/app/src/a/b.ts", 1);
    await fixture.file("code/app/.git/index", 1);
    await fixture.file("code/app/node_modules/dep/index.js", 1);
    await setAgeDeep(project, 31);
  });

  const stale = () => isStaleProject(nodeModules, home, NOW);

  it("is stale when everything is 31 days old", async () => {
    expect(await stale()).toBe(true);
  });

  it("is not stale at exactly 30 days", async () => {
    await setAgeDeep(project, 30);
    expect(await stale()).toBe(false);
  });

  it.each([
    "src/a/b.ts",
    ".git/index",
    "package.json",
    "src/a",
    "node_modules",
  ])("is not stale when %s changed yesterday", async (rel) => {
    await setAge(join(project, rel), 1);
    expect(await stale()).toBe(false);
  });

  it("ignores what is inside any node_modules", async () => {
    await fixture.file("code/app/node_modules/dep/new.js", 1);
    await fixture.file("code/app/src/node_modules/x/new.js", 1);
    await setAge(join(project, "src"), 31);
    await setAge(nodeModules, 31);
    expect(await stale()).toBe(true);
  });

  it("ignores the project folder's own time and .DS_Store files", async () => {
    await fixture.file("code/app/.DS_Store", 1);
    await fixture.file("code/app/src/.DS_Store", 1);
    await setAge(join(project, "src"), 31);
    await setAge(project, 0);
    expect(await stale()).toBe(true);
  });

  it("counts a symlink's own time without following it", async () => {
    await fixture.file("elsewhere/new.txt", 1);
    const link = join(project, "src/link");
    await symlink(join(home, "elsewhere"), link);
    await setAge(link, 31);
    await setAge(dirname(link), 31);
    expect(await stale()).toBe(true);

    await setAge(link, 1);
    expect(await stale()).toBe(false);
  });

  it("is not stale with an unreadable subfolder", async () => {
    const locked = join(project, "src/a");
    await chmod(locked, 0o000);
    try {
      expect(await stale()).toBe(false);
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it("is not stale for a missing or symlinked node_modules", async () => {
    const link = join(home, "code/other/node_modules");
    await mkdir(dirname(link));
    await symlink(nodeModules, link);
    await setAge(link, 31);

    expect(await isStaleProject(link, home, NOW)).toBe(false);
    expect(await isStaleProject(join(home, "no/node_modules"), home, NOW)).toBe(
      false,
    );
  });

  it("rejects when the signal is aborted", async () => {
    await expect(
      isStaleProject(nodeModules, home, NOW, AbortSignal.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  describe("with node_modules directly in the home folder", () => {
    beforeEach(async () => {
      nodeModules = join(home, "node_modules");
      await fixture.file("node_modules/dep/index.js", 1);
      await setAgeDeep(nodeModules, 31);
    });

    it("ignores unrelated new files, even without a manifest", async () => {
      await fixture.file("notes.txt", 1);
      expect(await stale()).toBe(true);
    });

    it.each([
      "package.json",
      "package-lock.json",
      "npm-shrinkwrap.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
    ])("is not stale when %s is new", async (name) => {
      await fixture.file(name, 1);
      expect(await stale()).toBe(false);
    });

    it("is not stale when node_modules itself is new", async () => {
      await setAge(nodeModules, 1);
      expect(await stale()).toBe(false);
    });
  });
});

describe("isStaleDownload", () => {
  const later = () => Date.now() + 91 * DAY;

  it("is not stale while the ctime is recent", async () => {
    const path = await fixture.file("Downloads/a.zip", 1, 200);
    expect(await isStaleDownload(path, Date.now())).toBe(false);
    expect(await isStaleDownload(path, later())).toBe(true);
  });

  it("needs the ctime to be strictly older than 90 days", async () => {
    const path = await fixture.file("Downloads/a.zip", 1, 200);
    const { ctimeNs } = await lstat(path, { bigint: true });
    const boundary = Number(ctimeNs / 1_000_000n) + 90 * DAY;

    expect(await isStaleDownload(path, boundary)).toBe(false);
    expect(await isStaleDownload(path, boundary + 1)).toBe(true);
  });

  it("needs the mtime to be strictly older than 90 days", async () => {
    const path = await fixture.file("Downloads/a.zip", 1);
    await setAge(path, -100);
    const boundary = NOW + 190 * DAY;

    expect(await isStaleDownload(path, boundary)).toBe(false);
    expect(await isStaleDownload(path, boundary + 1000)).toBe(true);
  });

  it("looks at every mtime inside a folder", async () => {
    const folder = join(home, "Downloads/set");
    await fixture.file("Downloads/set/sub/a.bin", 1);
    await setAgeDeep(folder, 0);
    expect(await isStaleDownload(folder, later())).toBe(true);

    const inside = await fixture.file("Downloads/set/sub/new.bin", 1);
    await setAge(inside, -100);
    expect(await isStaleDownload(folder, later())).toBe(false);
  });

  it("counts node_modules inside a download", async () => {
    const inside = await fixture.file("Downloads/set/node_modules/a.js", 1);
    await setAge(inside, -100);
    expect(await isStaleDownload(join(home, "Downloads/set"), later())).toBe(
      false,
    );
  });

  it("skips .DS_Store files but not folder times", async () => {
    const folder = join(home, "Downloads/set");
    const store = await fixture.file("Downloads/set/.DS_Store", 1);
    await mkdir(join(folder, "sub"));
    await setAge(store, -100);
    expect(await isStaleDownload(folder, later())).toBe(true);

    await setAge(join(folder, "sub"), -100);
    expect(await isStaleDownload(folder, later())).toBe(false);
  });

  it("is not stale with a locked subfolder", async () => {
    const folder = join(home, "Downloads/set");
    const locked = dirname(
      await fixture.file("Downloads/set/locked/a.bin", 1, 200),
    );
    await utimes(folder, new Date(0), new Date(0));
    await chmod(locked, 0o000);
    try {
      expect(await isStaleDownload(folder, later())).toBe(false);
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it("is not stale for a missing path or a symlink", async () => {
    const target = await fixture.file("Downloads/a.zip", 1, 200);
    const link = join(home, "Downloads/link");
    await symlink(target, link);

    expect(await isStaleDownload(link, later())).toBe(false);
    expect(await isStaleDownload(join(home, "missing"), later())).toBe(false);
  });

  it("rejects when the signal is aborted", async () => {
    await expect(
      isStaleDownload(home, later(), AbortSignal.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
