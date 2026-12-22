import { execFile } from "node:child_process";
import { chmod, link, lstat, mkdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { measure } from "../src/measure.ts";
import { makeHome } from "./fixtures.ts";

const MiB = 1_048_576;
const run = promisify(execFile);

let fixture: Awaited<ReturnType<typeof makeHome>>;

beforeEach(async () => {
  fixture = await makeHome();
});

afterEach(async () => {
  await fixture.cleanup();
});

async function measured(path: string) {
  const result = await measure(path, {});
  if (!result) throw new Error(`nothing measured at ${path}`);
  return result;
}

describe("measure", () => {
  it("agrees with du", async () => {
    await fixture.file("tree/a.bin", 10_000);
    await fixture.file("tree/b.bin", MiB);
    await fixture.file("tree/sub/c.bin", 3 * MiB + 17);
    const tree = join(fixture.home, "tree");

    const { stdout } = await run("du", ["-sk", tree]);
    const result = await measured(tree);

    expect(
      Math.abs(result.bytes / 1024 - Number.parseInt(stdout, 10)),
    ).toBeLessThanOrEqual(1);
    expect(result.incomplete).toBe(false);
  });

  it("measures a single file and reports its identity", async () => {
    const path = await fixture.file("one.bin", MiB);
    const stats = await lstat(path, { bigint: true });

    expect(await measure(path, {})).toEqual({
      bytes: Number(stats.blocks) * 512,
      incomplete: false,
      identity: { dev: stats.dev, ino: stats.ino },
    });
  });

  it("counts hard links once", async () => {
    const original = await fixture.file("tree/a.bin", 2 * MiB);
    await link(original, join(fixture.home, "tree/b.bin"));

    const result = await measured(join(fixture.home, "tree"));

    expect(result.bytes).toBe(2 * MiB);
  });

  it("does not follow symlinks", async () => {
    await fixture.file("outside/big.bin", 5 * MiB);
    await fixture.file("tree/small.bin", MiB);
    await symlink(
      join(fixture.home, "outside"),
      join(fixture.home, "tree/link"),
    );

    const result = await measured(join(fixture.home, "tree"));

    expect(result.bytes).toBe(MiB);
  });

  it("returns nothing for a symlink or a missing path", async () => {
    await fixture.file("outside/big.bin", MiB);
    const symlinkPath = join(fixture.home, "link");
    await symlink(join(fixture.home, "outside"), symlinkPath);
    const file = await fixture.file("file.bin", 1);

    expect(await measure(symlinkPath, {})).toBeUndefined();
    expect(await measure(join(fixture.home, "missing"), {})).toBeUndefined();
    expect(await measure(join(file, "below-a-file"), {})).toBeUndefined();
  });

  it("marks a locked subfolder as incomplete and counts the rest", async () => {
    await fixture.file("tree/open.bin", MiB);
    const locked = dirname(await fixture.file("tree/locked/hidden.bin", MiB));
    await chmod(locked, 0o000);
    try {
      const result = await measured(join(fixture.home, "tree"));

      expect(result.incomplete).toBe(true);
      expect(result.bytes).toBe(MiB);
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it("throws when the path itself cannot be read", async () => {
    const locked = join(fixture.home, "locked");
    await mkdir(locked);
    await chmod(locked, 0o000);
    try {
      await expect(measure(locked, {})).rejects.toMatchObject({
        code: "EACCES",
      });
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it("measures names with umlauts and line breaks", async () => {
    await fixture.file("tree/Größe mit\nUmbruch.bin", MiB);

    const result = await measured(join(fixture.home, "tree"));

    expect(result).toMatchObject({ bytes: MiB, incomplete: false });
  });

  it("measures folders with more entries than it reads at once", async () => {
    await Promise.all(
      Array.from({ length: 200 }, (_, i) =>
        fixture.file(`tree/d${i % 2}/f${i}`, 1),
      ),
    );
    const tree = join(fixture.home, "tree");

    const { stdout } = await run("du", ["-sk", tree]);
    const result = await measured(tree);

    expect(result.bytes / 1024).toBe(Number.parseInt(stdout, 10));
  });

  it("rejects when the signal is already aborted", async () => {
    await fixture.file("tree/a.bin", 1);

    await expect(
      measure(join(fixture.home, "tree"), { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
