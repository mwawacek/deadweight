import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from "@playwright/test";
import type { ScanUpdate } from "../src/shared/contract.ts";

const APP_DIR = join(import.meta.dirname, "..");
const DEMO_ENV = { ...process.env, DEADWEIGHT_DEMO: "1" };

/** Written to stderr by the debugger Playwright connects to, not by the app. */
const DEBUGGER_OUTPUT =
  /^(Debugger (listening on|attached)|DevTools listening on|For help, see:|Waiting for the debugger to disconnect)/;

let temp: string;
let netLog: string;
let args: string[];
let app: ElectronApplication;
let page: Page;
let stderr: string;

test.beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "deadweight-e2e-"));
  netLog = join(temp, "net-log.json");
  args = [
    APP_DIR,
    `--user-data-dir=${join(temp, "profile")}`,
    `--log-net-log=${netLog}`,
  ];
  app = await electron.launch({ args, env: DEMO_ENV });
  stderr = "";
  app.process().stderr?.on("data", (chunk) => {
    stderr += chunk;
  });
  page = await app.firstWindow();
  await expect(page.getByRole("heading")).toHaveText("Deadweight");
});

test.afterEach(async () => {
  await app.close();
  await rm(temp, { recursive: true });
});

/** Closes the window like a user does and waits for the app to end. */
async function closeWindow(): Promise<number | null> {
  const exited = once(app.process(), "close");
  await app.evaluate(({ BrowserWindow }) => {
    // Later, as the app would be gone before it could answer this call.
    setTimeout(() => BrowserWindow.getAllWindows()[0]?.close());
  });
  const [code] = await exited;
  return code;
}

test("opens one window on the bundled page", async () => {
  expect(page.url()).toBe("app://bundle/index.html");
  const size = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      size: window.getSize(),
      minimum: window.getMinimumSize(),
    })),
  );
  expect(size).toEqual([{ size: [980, 720], minimum: [640, 480] }]);
});

test("gives the page the contract and nothing of Node", async () => {
  const seen = await page.evaluate(async () => ({
    api: Object.entries(window.deadweight).map(
      ([name, value]) => `${name}: ${typeof value}`,
    ),
    globals: ["require", "process", "module", "Buffer"].filter(
      (name) => name in window,
    ),
    info: await window.deadweight.getAppInfo(),
  }));
  expect(seen.api.sort()).toEqual([
    "emptyTrash: function",
    "getAppInfo: function",
    "getDiskUsage: function",
    "onScanEvent: function",
    "openPrivacySettings: function",
    "revealItem: function",
    "startScan: function",
    "trashItems: function",
  ]);
  expect(seen.globals).toEqual([]);
  expect(seen.info).toEqual({ demo: true });
});

test("answers startScan before the first update", async () => {
  const log = await page.evaluate(async () => {
    const entries: { reply?: string; updates?: unknown[] }[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    window.deadweight.onScanEvent((...updates: ScanUpdate[]) => {
      entries.push({ updates });
      if (updates[0]?.type === "completed") resolve();
    });
    const result = await window.deadweight.startScan();
    entries.push({ reply: result.ok ? result.value.scanId : result.code });
    await promise;
    return entries;
  });
  const [first, ...rest] = log;
  expect(first?.reply).toMatch(/^[0-9a-f-]{36}$/);
  expect(rest).toHaveLength(15);
  for (const { updates } of rest) {
    expect(updates).toEqual([
      expect.objectContaining({ scanId: first?.reply }),
    ]);
  }
});

test("stops sending updates after unsubscribing", async () => {
  const counts = await page.evaluate(async () => {
    let removed = 0;
    const { promise, resolve } = Promise.withResolvers<void>();
    const unsubscribe = window.deadweight.onScanEvent(() => {
      removed++;
      unsubscribe();
    });
    window.deadweight.onScanEvent(({ type }) => {
      if (type === "completed") resolve();
    });
    await window.deadweight.startScan();
    await promise;
    return removed;
  });
  expect(counts).toBe(1);
});

test("refuses other pages, windows and permissions", async () => {
  const opened = await page.evaluate(async () => {
    const child = window.open("https://example.com");
    const permission = await Notification.requestPermission();
    location.href = "https://example.com";
    return { child, permission };
  });
  expect(opened).toEqual({ child: null, permission: "denied" });
  // Would fail if the page had gone.
  await page.evaluate(() => window.deadweight.getAppInfo());
  expect(page.url()).toBe("app://bundle/index.html");
  expect(app.windows()).toHaveLength(1);
});

test("sends no network requests", async () => {
  const blocked = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      violations.push(event.effectiveDirective);
    });
    await fetch("https://example.com").catch(() => {});
    const image = new Image();
    const failed = new Promise((resolve) => {
      image.onerror = resolve;
    });
    image.src = "https://example.com/x.png";
    await failed;
    await window.deadweight.startScan();
    return violations;
  });
  expect(blocked).toEqual(["connect-src", "img-src"]);
  await closeWindow();

  // Chromium's own record of everything its network stack did.
  const log = await readFile(netLog, "utf8");
  expect(log).toContain('"constants"');
  const events = log.slice(log.indexOf('"events"'));
  expect(events.match(/\b(?:https?|wss?):\/\/[^"]*/g) ?? []).toEqual([]);
});

test("leaves the window to the first instance", async () => {
  const second = spawn(app.process().spawnfile, args.slice(0, 2), {
    env: DEMO_ENV,
    stdio: "ignore",
  });
  const [code] = await once(second, "exit");
  expect(code).toBe(0);
  expect(app.windows()).toHaveLength(1);
});

test("quits cleanly when closed during a scan", async () => {
  await page.evaluate(async () => {
    const started = new Promise<void>((resolve) => {
      window.deadweight.onScanEvent(() => resolve());
    });
    await window.deadweight.startScan();
    await started;
  });
  expect(await closeWindow()).toBe(0);
  const output = stderr
    .split("\n")
    .filter((line) => line.trim() !== "" && !DEBUGGER_OUTPUT.test(line));
  expect(output).toEqual([]);
});
