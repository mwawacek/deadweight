import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  CATEGORY_IDS,
  type CategoryId,
  type CategoryResult,
  type ScanItem,
} from "@deadweight/core";
import type { Backend } from "./backend.ts";

export const DEMO_HOME = "/Users/demo";

const MB = 1_000_000;
const TOTAL_BYTES = 494_384 * MB;
const TRASH_MS = 120;
const EMPTY_TRASH_MS = 900;

type DemoItem = Pick<
  ScanItem,
  "path" | "root" | "bytes" | "incomplete" | "preselected"
>;

interface DemoCategory {
  /** When its result is there, counted from the start of the scan. */
  ms: number;
  items: DemoItem[];
  unreadable?: string[];
  /** Set if the whole category cannot be read. */
  denied?: string;
}

const inHome = (path: string) => join(DEMO_HOME, path);

/** Entries of one folder, by name and size in megabytes. */
function entries(
  root: string,
  sizes: Record<string, number>,
  options: { preselected?: boolean; incomplete?: string[] } = {},
): DemoItem[] {
  return Object.entries(sizes).map(([name, megabytes]) => ({
    path: inHome(join(root, name)),
    root: inHome(root),
    // Not round, as real sizes never are.
    bytes: megabytes * MB + name.length * 4096,
    incomplete: options.incomplete?.includes(name) ?? false,
    preselected: options.preselected ?? true,
  }));
}

/** This one cannot be moved, to show how the app reports that. */
const UNMOVABLE = inHome("Library/Caches/pip");

/** Locked, as if access had been declined when macOS asked for it. */
const LOCKED = inHome("Downloads");

const CATEGORIES: Record<CategoryId, DemoCategory> = {
  caches: {
    ms: 900,
    items: [
      ...entries("Library/Caches", {
        "com.spotify.client": 3872,
        Homebrew: 913,
        "ms-playwright": 874,
        pip: 238,
      }),
      ...entries(
        "Library/Caches",
        { Google: 2146, "com.apple.Safari": 402 },
        { preselected: false },
      ),
    ],
  },
  logs: {
    ms: 500,
    items: entries("Library/Logs", {
      DiagnosticReports: 184,
      JetBrains: 61,
      Homebrew: 17,
    }),
  },
  xcode: {
    ms: 1500,
    items: [
      ...entries(
        "Library/Developer/Xcode/DerivedData",
        {
          "Trailmix-bqkzhwvfxunaodgjrmteyclpisvh": 6820,
          "Sundial-dtrmplsoeyacgkqwzbnfuhvxjria": 3415,
          "PocketAtlas-gnwqicbvjhxeumtsakzrfdoylpqb": 1270,
        },
        { incomplete: ["Sundial-dtrmplsoeyacgkqwzbnfuhvxjria"] },
      ),
      ...entries(
        "Library/Developer/Xcode/iOS DeviceSupport",
        { "iPhone18,1 26.1 (23B85)": 5230 },
        { preselected: false },
      ),
    ],
  },
  dev: {
    ms: 1200,
    items: [
      {
        path: inHome(".npm/_cacache"),
        root: inHome(".npm/_cacache"),
        bytes: 3_318_546_432,
        incomplete: false,
        preselected: true,
      },
      {
        path: inHome(".gradle/caches"),
        root: inHome(".gradle/caches"),
        bytes: 1_964_290_048,
        incomplete: false,
        preselected: true,
      },
      ...entries(".cache", { huggingface: 1480 }, { preselected: false }),
    ],
  },
  // The last three arrive together, as in a real scan. Two of them search the
  // whole home folder, so they miss what is locked for the third.
  modules: {
    ms: 2400,
    items: entries(
      "",
      {
        "Projects/trailmix-web/node_modules": 1130,
        "Projects/recipe-box/node_modules": 742,
        "Projects/archive/weather-wall/node_modules": 418,
      },
      { preselected: false },
    ),
    unreadable: [LOCKED],
  },
  downloads: { ms: 2400, items: [], denied: LOCKED },
  large: {
    ms: 2400,
    items: entries(
      "",
      {
        "Movies/Lake weekend.mov": 8460,
        "Documents/Backups/old-laptop.dmg": 5120,
        "Music/Sessions/Live set 04.wav": 1390,
      },
      { preselected: false },
    ),
    unreadable: [LOCKED],
  },
};

/** An invented Mac that lives in memory only and forgets all on quitting. */
export function createDemo(): Pick<Backend, "scanner" | "verify" | "platform"> {
  const sizes = new Map(
    Object.values(CATEGORIES)
      .flatMap(({ items }) => items)
      .map(({ path, bytes }) => [path, bytes]),
  );
  let freeBytes = 61_348 * MB;
  let trashBytes = 1_872 * MB;

  function result(categoryId: CategoryId): CategoryResult {
    const { items, unreadable = [], denied } = CATEGORIES[categoryId];
    if (denied !== undefined) {
      const code = "access-denied";
      return { status: "failed", categoryId, code, path: denied };
    }
    const present = items
      .filter(({ path }) => sizes.has(path))
      .toSorted((a, b) => b.bytes - a.bytes)
      .map((item) => ({
        ...item,
        id: randomUUID(),
        categoryId,
        identity: { dev: 0n, ino: 0n },
      }));
    return { status: "done", categoryId, items: present, unreadable };
  }

  return {
    scanner({ signal, onEvent }) {
      for (const categoryId of CATEGORY_IDS) {
        onEvent({ type: "started", categoryId });
      }
      return Promise.all(
        CATEGORY_IDS.map(async (categoryId) => {
          await wait(CATEGORIES[categoryId].ms, signal);
          const finished = result(categoryId);
          onEvent({ type: "finished", result: finished });
          return finished;
        }),
      );
    },

    verify: async ({ path }) =>
      sizes.has(path) ? { ok: true } : { ok: false, code: "missing" },

    platform: {
      async trash(path) {
        await wait(TRASH_MS);
        const bytes = sizes.get(path);
        if (bytes === undefined || path === UNMOVABLE) {
          throw new Error("The demo refuses to move this item");
        }
        sizes.delete(path);
        trashBytes += bytes;
      },
      reveal() {},
      async emptyTrash() {
        await wait(EMPTY_TRASH_MS);
        freeBytes += trashBytes;
        trashBytes = 0;
        return { ok: true, value: null };
      },
      diskUsage: async () => ({ totalBytes: TOTAL_BYTES, freeBytes }),
      async openPrivacySettings() {},
    },
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
