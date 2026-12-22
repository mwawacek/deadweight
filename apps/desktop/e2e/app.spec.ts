import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATEGORY_IDS } from "@deadweight/core/types";
import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { INVOKE_CHANNELS, SCAN_EVENT_CHANNEL } from "../src/shared/channels.ts";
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
  await launch();
});

test.afterEach(async () => {
  await app.close();
  await rm(temp, { recursive: true });
});

async function launch(locale = "en-US"): Promise<void> {
  app = await electron.launch({ args, env: DEMO_ENV, locale });
  stderr = "";
  app.process().stderr?.on("data", (chunk) => {
    stderr += chunk;
  });
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Deadweight",
  );
}

const button = (name: string | RegExp) => page.getByRole("button", { name });

/** Starts the first scan and waits for its end. */
async function scan(): Promise<void> {
  await button("Start scan").click();
  await expect(page.getByRole("status")).toContainText("Scan finished");
}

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
  const { windows, workArea } = await app.evaluate(
    ({ BrowserWindow, screen }) => ({
      windows: BrowserWindow.getAllWindows().map((window) => ({
        size: window.getSize(),
        minimum: window.getMinimumSize(),
      })),
      workArea: screen.getPrimaryDisplay().workAreaSize,
    }),
  );
  // macOS shrinks a window that is too high for the screen.
  const height = Math.min(720, workArea.height);
  expect(windows).toEqual([{ size: [980, height], minimum: [640, 480] }]);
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

    const api = window.deadweight;
    const itemIds: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    api.onScanEvent((update) => {
      if (update.type === "completed") resolve();
      if (update.type !== "finished") return;
      if (update.category.status !== "done") return;
      itemIds.push(...update.category.items.map((item) => item.id));
    });
    const started = await api.startScan();
    await promise;
    const trashed =
      started.ok &&
      (await api.trashItems(started.value.scanId, itemIds.slice(0, 1)));
    const emptied = await api.emptyTrash();
    return { violations, trashed, emptied };
  });
  expect(blocked).toEqual({
    violations: ["connect-src", "img-src"],
    trashed: { ok: true, value: [{ itemId: expect.any(String), ok: true }] },
    emptied: { ok: true, value: null },
  });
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

test("quits when the page cannot be loaded", async () => {
  const broken = spawn(
    app.process().spawnfile,
    [APP_DIR, `--user-data-dir=${join(temp, "broken-profile")}`],
    {
      // Nothing can listen on this port.
      env: { ...DEMO_ENV, ELECTRON_RENDERER_URL: "http://localhost:0" },
      stdio: "ignore",
    },
  );
  const [code] = await once(broken, "exit");
  expect(code).toBe(1);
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

test("waits for the first scan, then scans on every start", async () => {
  await expect(page.getByText("macOS may ask for access")).toBeVisible();
  await expect(page.getByRole("region")).toHaveCount(7);
  await expect(page.getByText("Scan first to be able")).toBeVisible();
  await scan();
  await expect(page.getByText("macOS may ask for access")).toBeHidden();
  await expect(page.getByRole("region")).toHaveCount(7);
  await expect(page.getByText("measuring …")).toHaveCount(0);

  await app.close();
  await launch();
  await expect(button("Scanning …")).toBeDisabled();
  await expect(page.getByText(/\d of 7 categories done/)).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Scan finished");
  await expect(button("Scan again")).toBeEnabled();
});

test("loads its own fonts", async () => {
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter((font) => font.status === "loaded")
      .map((font) => font.family.replaceAll('"', ""));
  });
  expect(new Set(fonts)).toEqual(new Set(["IBM Plex Sans", "IBM Plex Mono"]));
});

test("moves the selection only after a confirmation", async () => {
  await scan();
  await expect(page.getByText(/^\d+ items selected · up to /)).toBeVisible();
  const caches = page.getByRole("region", { name: "App caches" });
  await caches.getByRole("button", { name: "App caches" }).click();
  await expect(caches.getByRole("listitem")).toHaveCount(6);

  const trash = button("Move to Trash");
  await trash.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(/Move \d+ items to the Trash\?/);
  await expect(dialog).toContainText("Some sizes are minimums");
  // The categories are collapsed at first, so this has to say what is selected.
  await expect(dialog.getByRole("listitem")).toHaveText([
    /^App caches\s*4 items\s*5\.9\sGB$/,
    /^Logs\s*3 items\s*262\sMB$/,
    /^Xcode\s*3 items\s*11\.5\sGB$/,
    /^Developer caches\s*2 items\s*5\.3\sGB$/,
  ]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(trash).toBeFocused();
  await expect(caches.getByRole("listitem")).toHaveCount(6);

  await trash.click();
  await dialog.getByRole("button", { name: "Move to Trash" }).click();
  const notice = page.locator(".notice");
  await expect(notice).toContainText(/Moved \d+ items \(up to .+\sGB\)/);
  await expect(notice).toContainText("1 item not moved");
  // What could not be moved, and what was not selected.
  await expect(caches.getByRole("listitem")).toHaveCount(3);
  await expect(
    caches.getByRole("listitem").filter({ hasText: "~/Library/Caches/pip" }),
  ).toContainText("macOS refused");
  await expect(page.getByText("Nothing selected")).toBeVisible();
  const logs = page.getByRole("region", { name: "Logs" });
  await logs.getByRole("button").click();
  await expect(logs).toContainText("Nothing left here.");
});

test("opens the category of an item that could not be moved", async () => {
  await scan();
  await button("Move to Trash").click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("macOS refused")).toBeInViewport();
});

test("empties the whole Trash after a warning", async () => {
  const free = page.getByText(/ free of /);
  const before = await free.textContent();
  await button("Empty Trash").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Everything in the Trash is deleted");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(free).toHaveText(before ?? "");

  await button("Empty Trash").click();
  await dialog.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.locator(".notice")).toHaveText("The Trash is empty.");
  await expect(free).not.toHaveText(before ?? "");
});

test("explains how to empty the Trash without permission", async () => {
  await app.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { ok: false, code: "automation-denied" };
    });
  }, INVOKE_CHANNELS.emptyTrash);
  await button("Empty Trash").click();
  await button("Delete permanently").click();
  const notice = page.locator(".notice");
  await expect(notice).toContainText("Privacy & Security > Automation");
  await expect(notice).toContainText("in Finder");
  await expect(button("Empty Trash")).toBeEnabled();

  // The same message has to go first, or it would not be announced again.
  await button("Empty Trash").click();
  await button("Delete permanently").click();
  await expect(notice).not.toContainText("Automation");
  await expect(notice).toContainText("Privacy & Security > Automation");
});

/** Lets the next scans fail in every category. */
async function failScans(code: "access-denied" | "unknown"): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow, ipcMain }, { channel, eventChannel, ids, code }) => {
      let scans = 0;
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => {
        const scanId = `scan-${++scans}`;
        const contents = BrowserWindow.getAllWindows()[0]?.webContents;
        setTimeout(() => {
          for (const categoryId of ids) {
            const path = "~/Library";
            const category = { status: "failed", categoryId, code, path };
            const update = { scanId, type: "finished", category };
            contents?.send(eventChannel, update);
          }
          contents?.send(eventChannel, { scanId, type: "completed" });
        }, 50);
        return { ok: true, value: { scanId } };
      });
    },
    {
      channel: INVOKE_CHANNELS.startScan,
      eventChannel: SCAN_EVENT_CHANNEL,
      ids: [...CATEGORY_IDS],
      code,
    },
  );
}

test("leads to the system settings if everything is locked", async () => {
  await failScans("access-denied");
  await button("Start scan").click();
  const notice = page.locator(".notice");
  await expect(notice).toContainText("could not read anything");
  await expect(notice.getByRole("button")).toHaveText("Open Full Disk Access");
  await expect(page.getByRole("status")).not.toContainText("Scan finished");
});

test("offers another scan if everything failed for other reasons", async () => {
  await failScans("unknown");
  await button("Start scan").click();
  const notice = page.locator(".notice");
  await expect(notice).toContainText("The scan failed");
  await expect(notice).not.toContainText("Full Disk Access");
  await notice.getByRole("button", { name: "Scan again" }).click();
  // The button goes away during the scan, the one in the header does not.
  await expect(
    page.getByRole("banner").getByRole("button", { name: "Scan again" }),
  ).toBeFocused();
  await expect(notice).toContainText("The scan failed");
});

test("offers another scan if moving was cut off", async () => {
  await scan();
  await app.evaluate(({ ipcMain }, channel) => {
    // Without a handler, the call is rejected instead of answered.
    ipcMain.removeHandler(channel);
  }, INVOKE_CHANNELS.trashItems);
  await button("Move to Trash").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Move to Trash" })
    .click();
  const notice = page.locator(".notice");
  await expect(notice).toContainText("may already be in the Trash");
  await expect(notice.getByRole("button")).toHaveText("Scan again");
});

test("explains what could not be read", async () => {
  await scan();
  const downloads = page.getByRole("region", { name: "Old downloads" });
  await expect(downloads).toContainText("locked");
  await downloads.getByRole("button").click();
  await expect(downloads).toContainText("does not let Deadweight read");
  await expect(
    downloads.getByRole("button", { name: "Open Full Disk Access" }),
  ).toBeVisible();

  const large = page.getByRole("region", { name: "Large files" });
  await expect(large).toContainText("partly searched");
  await large.getByRole("button").click();
  await expect(large.getByText("~/Downloads", { exact: true })).toBeVisible();
});

test("works with the keyboard alone", async () => {
  const { keyboard } = page;
  const focus = async (target: ReturnType<typeof button>) => {
    for (let presses = 0; presses < 80; presses++) {
      await keyboard.press("Tab");
      const focused = await target.evaluate(
        (element) => element === document.activeElement,
      );
      if (focused) return;
    }
    throw new Error("The keyboard does not reach this element");
  };

  await focus(button("Start scan"));
  await keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Scan finished");
  await expect(button("Scan again")).toBeFocused();

  await focus(button("Old node_modules"));
  await keyboard.press("Enter");
  await focus(page.getByRole("checkbox", { name: /trailmix-web/ }));
  await keyboard.press("Space");
  await focus(button("Move to Trash"));
  await keyboard.press("Enter");
  await expect(button("Cancel")).toBeFocused();
  await keyboard.press("Tab");
  await keyboard.press("Enter");

  const notice = page.locator(".notice");
  await expect(notice).toContainText("not moved");
  await expect(button("Move to Trash")).toBeFocused();
  await focus(notice.getByRole("button", { name: "Empty Trash" }));
  await keyboard.press("Enter");
  await focus(button("Delete permanently"));
  await keyboard.press("Enter");
  await expect(notice).toHaveText("The Trash is empty.");
  // Its button is gone, but the place in the page is not lost.
  await expect(notice).toBeFocused();
});

test("speaks German on a German system", async () => {
  await app.close();
  await launch("de-DE");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await button("Scan starten").click();
  await expect(page.getByRole("status")).toContainText("Scan fertig");
  await expect(
    page.getByText(/^\d+ Elemente ausgewählt · bis zu \d+,\d\sGB$/),
  ).toBeVisible();
});
