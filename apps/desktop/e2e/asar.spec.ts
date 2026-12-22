import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { _electron as electron, expect, test } from "@playwright/test";
import type { ScanUpdate } from "../src/shared/contract.ts";

// The only test of the real scan inside Electron, and so of its patched file
// system. It reads a temporary home and must never move or empty anything.

const APP_DIR = join(import.meta.dirname, "..");
const MEBIBYTE = 1_048_576;

let temp: string;
let home: string;

test.beforeEach(async () => {
  temp = await mkdtemp(join(await realpath(tmpdir()), "deadweight-asar-"));
  home = join(temp, "home");
  await mkdir(home);
});

test.afterEach(() => rm(temp, { recursive: true }));

/** An archive as Electron reads it: sizes, a JSON index, then the files. */
function asarArchive(content: Buffer): Buffer {
  const index = Buffer.from(
    JSON.stringify({
      files: { "data.bin": { size: content.length, offset: "0" } },
    }),
  );
  const padded = Math.ceil(index.length / 4) * 4;
  const sizes = Buffer.alloc(16);
  [4, padded + 8, padded + 4, index.length].forEach((value, position) => {
    sizes.writeUInt32LE(value, position * 4);
  });
  return Buffer.concat([
    sizes,
    index,
    Buffer.alloc(padded - index.length),
    content,
  ]);
}

test("measures .asar files like any other file", async () => {
  const random = randomBytes(5 * MEBIBYTE);
  const files = {
    "Library/Caches/archive/app.asar": asarArchive(random),
    "Library/Caches/plain/app.bin": random,
    // Only named like an archive. In a category of its own, as Electron's
    // error about it would hide what happens to the others.
    "Library/Logs/random/app.asar": random,
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(home, path)), { recursive: true });
    await writeFile(join(home, path), content);
  }

  const { DEADWEIGHT_DEMO: _, ...inherited } = process.env;
  const env = { ...inherited, HOME: home };
  expect(env.HOME.startsWith(`${await realpath(tmpdir())}${sep}`)).toBe(true);
  const app = await electron.launch({
    args: [APP_DIR, `--user-data-dir=${join(temp, "profile")}`],
    env,
    locale: "en-US",
  });
  try {
    const page = await app.firstWindow();
    // Nothing is scanned before the page asks for it.
    const seenHome = await app.evaluate(() =>
      process.getBuiltinModule("node:os").homedir(),
    );
    expect(seenHome).toBe(home);

    const updates = await page.evaluate(async () => {
      const seen: ScanUpdate[] = [];
      const { promise, resolve } = Promise.withResolvers<void>();
      window.deadweight.onScanEvent((update) => {
        seen.push(update);
        if (update.type === "completed") resolve();
      });
      await window.deadweight.startScan();
      await promise;
      return seen;
    });

    const measured = updates.flatMap((update) =>
      update.type === "finished" && update.category.status === "done"
        ? update.category.items.map(({ displayPath, bytes, incomplete }) => ({
            path: displayPath,
            bytes,
            incomplete,
          }))
        : [],
    );
    const expected = Object.keys(files).map((file) => {
      const path = dirname(file);
      const output = execFileSync("/usr/bin/du", ["-sk", join(home, path)]);
      const kibibytes = Number.parseInt(output.toString(), 10);
      return { path: `~/${path}`, bytes: kibibytes * 1024, incomplete: false };
    });
    const byPath = (a: { path: string }, b: { path: string }) =>
      a.path.localeCompare(b.path);
    expect(measured.sort(byPath)).toEqual(expected.sort(byPath));
  } finally {
    await app.close();
  }
});
