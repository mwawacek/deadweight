import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unpatchedFs } from "../unpatched-fs.ts";

let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "deadweight-")));
  await mkdir(join(root, "core"));
});
afterEach(() => rm(root, { recursive: true }));

/** Bundles core.ts, wrapped by the app like electron-vite does it. */
async function bundle(core: string, app = ""): Promise<string> {
  await writeFile(join(root, "core/index.ts"), core);
  await writeFile(
    join(root, "app.ts"),
    `${app}\nexport * from "./core/index.ts";`,
  );
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [unpatchedFs(join(root, "core"))],
    build: {
      ssr: join(root, "app.ts"),
      write: false,
      minify: false,
      rolldownOptions: {
        external: builtinModules.flatMap((name) => [name, `node:${name}`]),
      },
    },
  });
  if (!("output" in result)) throw new Error("Expected a single build");
  return result.output
    .map((file) => (file.type === "chunk" ? file.code : ""))
    .join("\n");
}

const PATCHED = /["'](?:node:)?fs(?:\/promises)?["']/;

describe("unpatchedFs", () => {
  it.each([
    'import { lstat } from "node:fs/promises"; export const x = lstat;',
    'import * as fs from "node:fs/promises"; export const x = fs.lstat;',
    'import fs from "fs/promises"; export const x = fs.lstat;',
    'import { lstatSync } from "node:fs"; export const x = lstatSync;',
    'import * as fs from "node:fs"; export const x = fs.promises.lstat;',
    'import fs from "fs"; export const x = fs.lstat;',
    'export { lstat } from "node:fs/promises";',
    'export const x = () => import("node:fs/promises");',
  ])("redirects %s", async (core) => {
    const code = await bundle(core);
    expect(code).toContain("original-fs");
    expect(code).not.toMatch(PATCHED);
  });

  it("leaves the fs of all other modules alone", async () => {
    const code = await bundle(
      'import { lstat } from "node:fs/promises"; export const x = lstat;',
      'import { readFile } from "node:fs/promises"; export const y = readFile;',
    );
    expect(code).toMatch(/import \{ readFile.* from "node:fs\/promises"/);
    expect(code).toContain("original-fs");
  });

  it.each(["node:child_process", "node:module", "some-package"])(
    "fails the build when a module imports %s",
    async (name) => {
      await expect(
        bundle(`import * as x from "${name}"; export { x };`),
      ).rejects.toThrow(`must not import ${name}`);
    },
  );

  it("lets modules import each other, in subfolders too", async () => {
    await mkdir(join(root, "core/deep"));
    await writeFile(
      join(root, "core/walk.ts"),
      'export { lstat } from "node:fs/promises";',
    );
    await writeFile(
      join(root, "core/deep/a.ts"),
      'export { lstat as x } from "../walk.ts";',
    );
    const code = await bundle('export { x } from "./deep/a.ts";');
    expect(code).toContain("original-fs");
    expect(code).not.toMatch(PATCHED);
  });

  // A module out there would get the patched fs.
  it.each(["../outside.ts", "./../outside.ts", "../core-old/outside.ts"])(
    "fails the build when a module imports %s",
    async (path) => {
      await mkdir(join(root, "core-old"));
      await writeFile(join(root, "core", path), "export const x = 1;");
      await expect(
        bundle(`import "node:fs"; export { x } from "${path}";`),
      ).rejects.toThrow(`must not import ${path}`);
    },
  );

  it("fails the build when a module asks for built-in modules at runtime", async () => {
    await expect(
      bundle(
        'import "node:fs"; export const x = process.getBuiltinModule("fs");',
      ),
    ).rejects.toThrow("must not use getBuiltinModule");
  });

  it("fails the build when there was nothing to redirect", async () => {
    await expect(bundle("export const x = 1;")).rejects.toThrow(
      "is the path still right",
    );
  });
});
