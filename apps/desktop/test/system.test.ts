import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSystem } from "../src/main/system.ts";

// The real home folder must never get into a test, not even its path.
const fake = vi.hoisted(() => ({ home: "" }));
vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  homedir: () => fake.home,
}));
vi.mock("electron", () => ({ shell: {} }));

let temp: string;

beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "deadweight-system-")));
  vi.stubEnv("DEADWEIGHT_DEMO", undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(temp, { recursive: true });
});

it("resolves a home folder that is a link", async () => {
  const home = join(temp, "volume", "home");
  await mkdir(home, { recursive: true });
  fake.home = join(temp, "link");
  await symlink(home, fake.home);

  expect((await createSystem()).home).toBe(home);
});
