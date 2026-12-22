import {
  chmod,
  lstat,
  mkdir,
  rename,
  rm,
  symlink,
  utimes,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CategoryId, ScanItem } from "../src/types.ts";
import { verifyItem } from "../src/verify.ts";
import { makeHome } from "./fixtures.ts";

const DAY = 86_400_000;

let fixture: Awaited<ReturnType<typeof makeHome>>;
let base: string;
let root: string;

beforeEach(async () => {
  fixture = await makeHome();
  // One level above the home folder, so that tests can move things out of it.
  base = fixture.home;
  root = join(base, "home", "Library", "Caches");
  await mkdir(root, { recursive: true });
});

afterEach(async () => {
  await fixture.cleanup();
});

/** Far enough ahead that everything just written counts as old. */
const LATER = Date.now() + 100 * DAY;

const verify = (item: ScanItem, now = LATER) => verifyItem(item, { now });

async function itemAt(
  path: string,
  itemRoot = root,
  categoryId: CategoryId = "caches",
): Promise<ScanItem> {
  const { dev, ino } = await lstat(path, { bigint: true });
  return {
    id: "id",
    categoryId,
    path,
    root: itemRoot,
    bytes: 1,
    incomplete: false,
    preselected: true,
    identity: { dev, ino },
  };
}

async function fileItem(...segments: string[]): Promise<ScanItem> {
  return itemAt(
    await fixture.file(join("home/Library/Caches", ...segments), 10),
  );
}

describe("verifyItem", () => {
  it("accepts an unchanged file and an unchanged folder", async () => {
    const file = await fileItem("app", "data");
    const folder = await itemAt(join(root, "app"));
    expect(await verify(file)).toEqual({ ok: true });
    expect(await verify(folder)).toEqual({ ok: true });
  });

  it("accepts a location reached through a link above it", async () => {
    await fileItem("data");
    await symlink(join(base, "home"), join(base, "alias"));
    const aliasRoot = join(base, "alias", "Library", "Caches");
    const item = await itemAt(join(aliasRoot, "data"), aliasRoot);
    expect(await verify(item)).toEqual({ ok: true });
  });

  it("reports a deleted item as missing", async () => {
    const item = await fileItem("data");
    await rm(item.path);
    expect(await verify(item)).toEqual({ ok: false, code: "missing" });
  });

  it("reports an item as missing if a file took its folder's place", async () => {
    const item = await fileItem("app", "data");
    await rm(join(root, "app"), { recursive: true });
    await fixture.file("home/Library/Caches/app", 10);
    expect(await verify(item)).toEqual({ ok: false, code: "missing" });
  });

  it("notices a new file of the same name", async () => {
    const item = await fileItem("data");
    // Kept aside, so the new file cannot be given the same inode.
    await rename(item.path, join(base, "aside"));
    await fixture.file("home/Library/Caches/data", 10);
    expect(await verify(item)).toEqual({ ok: false, code: "changed" });
  });

  it.each(["dev", "ino"] as const)("notices a different %s", async (key) => {
    const item = await fileItem("data");
    item.identity[key] += 1n;
    expect(await verify(item)).toEqual({ ok: false, code: "changed" });
  });

  it("rejects a symlink, even to the original item", async () => {
    const item = await fileItem("data");
    await rename(item.path, join(root, "moved"));
    await symlink(join(root, "moved"), item.path);
    expect(await verify(item)).toEqual({ ok: false, code: "symlink" });
  });

  it("calls a link to nowhere or to the outside a symlink", async () => {
    const item = await fileItem("data");
    await rename(item.path, join(base, "outside"));
    await symlink(join(base, "nowhere"), item.path);
    expect(await verify(item)).toEqual({ ok: false, code: "symlink" });
    await rm(item.path);
    await symlink(join(base, "outside"), item.path);
    expect(await verify(item)).toEqual({ ok: false, code: "symlink" });
  });

  it("rejects another item behind a linked parent folder", async () => {
    const item = await fileItem("app", "data");
    await fixture.file("outside/data", 10);
    await rename(join(root, "app"), join(base, "aside"));
    await symlink(join(base, "outside"), join(root, "app"));
    expect(await verify(item)).toEqual({ ok: false, code: "changed" });
  });

  it("rejects the same item once its parent folder moved out", async () => {
    const item = await fileItem("app", "data");
    await rename(join(root, "app"), join(base, "outside"));
    await symlink(join(base, "outside"), join(root, "app"));
    expect(await verify(item)).toEqual({ ok: false, code: "outside-root" });
  });

  it("rejects the same item once its whole location moved out", async () => {
    const item = await fileItem("data");
    await rename(root, join(base, "outside"));
    await symlink(join(base, "outside"), root);
    expect(await verify(item)).toEqual({ ok: false, code: "outside-root" });
  });

  it("rejects a sibling whose name starts like the location", async () => {
    const path = join(base, "home", "Library", "Caches-old");
    await mkdir(path);
    expect(await verify(await itemAt(path))).toEqual({
      ok: false,
      code: "outside-root",
    });
  });

  it("accepts names that merely start with two dots", async () => {
    expect(await verify(await fileItem("..data"))).toEqual({ ok: true });
  });

  it("reports an item it cannot check as changed", async () => {
    const item = await fileItem("app", "data");
    await chmod(join(root, "app"), 0o000);
    try {
      expect(await verify(item)).toEqual({ ok: false, code: "changed" });
    } finally {
      await chmod(join(root, "app"), 0o700);
    }
  });

  it.each([
    ["xcode", "Library/Developer/CoreSimulator/Caches"],
    ["dev", ".npm/_cacache"],
    ["dev", ".gradle/caches"],
  ] as const)("accepts the fixed %s folder %s itself", async (category, at) => {
    const path = join(base, "home", at);
    await mkdir(path, { recursive: true });
    expect(await verify(await itemAt(path, path, category))).toEqual({
      ok: true,
    });
  });

  it("rejects a fixed folder once a folder above it moved out", async () => {
    const path = join(base, "home/.npm/_cacache");
    await mkdir(path, { recursive: true });
    const item = await itemAt(path, path, "dev");
    await rename(join(base, "home/.npm"), join(base, "outside"));
    await symlink(join(base, "outside"), join(base, "home/.npm"));
    expect(await verify(item)).toEqual({ ok: false, code: "outside-root" });
  });

  it.each([
    ["caches", "Library/Caches"],
    ["xcode", "Library/Developer/Xcode/DerivedData"],
    ["dev", ".cache"],
    ["dev", "x.npm/_cacache"],
    ["caches", ".npm/_cacache"],
    ["downloads", "Downloads"],
    ["modules", ""],
    ["large", ""],
  ] as const)(
    "never accepts the %s location %s itself",
    async (category, at) => {
      const path = join(base, "home", at);
      await mkdir(path, { recursive: true });
      expect(await verify(await itemAt(path, path, category))).toEqual({
        ok: false,
        code: "outside-root",
      });
    },
  );
});

describe("verifyItem with an age to check", () => {
  let home: string;

  beforeEach(() => {
    home = join(base, "home");
  });

  async function download(): Promise<ScanItem> {
    await fixture.file("home/Downloads/old/inner/data", 10);
    const downloads = join(home, "Downloads");
    return itemAt(join(downloads, "old"), downloads, "downloads");
  }

  async function modules(): Promise<ScanItem> {
    await fixture.file("home/code/app/src/index.ts", 10);
    await fixture.file("home/code/app/node_modules/dep/index.js", 10);
    return itemAt(join(home, "code/app/node_modules"), home, "modules");
  }

  /** Changed one day before the check. */
  const touch = (path: string) => {
    const time = new Date(LATER - DAY);
    return utimes(join(home, path), time, time);
  };

  it("accepts what is still old", async () => {
    expect(await verify(await download())).toEqual({ ok: true });
    expect(await verify(await modules())).toEqual({ ok: true });
  });

  it("applies the 90 and 30 days of the scan", async () => {
    const now = Date.now();
    const old = await download();
    const project = await modules();
    const notOld = { ok: false, code: "not-old" };
    expect(await verify(old, now + 89 * DAY)).toEqual(notOld);
    expect(await verify(old, now + 91 * DAY)).toEqual({ ok: true });
    expect(await verify(project, now + 29 * DAY)).toEqual(notOld);
    expect(await verify(project, now + 31 * DAY)).toEqual({ ok: true });
  });

  it("keeps a download that was used since the scan", async () => {
    const item = await download();
    await touch("Downloads/old/inner/data");
    expect(await verify(item)).toEqual({ ok: false, code: "not-old" });
  });

  it("keeps node_modules if work on the project went on", async () => {
    const item = await modules();
    await touch("code/app/src/index.ts");
    expect(await verify(item)).toEqual({ ok: false, code: "not-old" });
  });

  it("counts what it cannot read as not old", async () => {
    const item = await modules();
    const locked = join(home, "code/app/src");
    await chmod(locked, 0o000);
    try {
      expect(await verify(item)).toEqual({ ok: false, code: "not-old" });
    } finally {
      await chmod(locked, 0o700);
    }
  });

  it("asks no age of the other categories", async () => {
    const item = await fileItem("data");
    expect(await verify(item, Date.now())).toEqual({ ok: true });
    const large = { ...item, categoryId: "large" as const };
    expect(await verify(large, Date.now())).toEqual({ ok: true });
  });

  it("rejects when aborted", async () => {
    const item = await download();
    await expect(
      verifyItem(item, { now: LATER, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
