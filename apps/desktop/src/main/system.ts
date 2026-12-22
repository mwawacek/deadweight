import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { scan, verifyItem } from "@deadweight/core";
import type { Backend } from "./backend.ts";
import { isDemo } from "./mode.ts";
import { createMacPlatform } from "./platform.ts";

/** The only place that connects the app to the real disk and Trash. */
export async function createSystem(): Promise<Backend> {
  if (isDemo()) throw new Error("The demo must not reach the real system");
  // Resolved once: paths are compared with it when they are verified.
  const home = await realpath(homedir());
  return {
    home,
    scanner: ({ signal, onEvent }) =>
      scan({ home, now: Date.now(), signal, onEvent }),
    verify: (item, signal) => verifyItem(item, { now: Date.now(), signal }),
    platform: createMacPlatform(home),
  };
}
