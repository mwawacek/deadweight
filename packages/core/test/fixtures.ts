import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const DAY_MS = 86_400_000;

/** A throwaway home folder; the real one is never touched by tests. */
export async function makeHome(): Promise<{
  home: string;
  file(rel: string, bytes: number, ageDays?: number): Promise<string>;
  cleanup(): Promise<void>;
}> {
  // tmpdir() sits behind a symlink on macOS; tests compare resolved paths.
  const home = await realpath(await mkdtemp(join(tmpdir(), "deadweight-")));
  return {
    home,
    async file(rel, bytes, ageDays) {
      const path = join(home, rel);
      await mkdir(dirname(path), { recursive: true });
      // Non-zero content, so no file system can store it as a hole.
      await writeFile(path, Buffer.alloc(bytes, 1));
      if (ageDays !== undefined) {
        const time = new Date(Date.now() - ageDays * DAY_MS);
        await utimes(path, time, time);
      }
      return path;
    },
    async cleanup() {
      await rm(home, { recursive: true, force: true });
    },
  };
}
