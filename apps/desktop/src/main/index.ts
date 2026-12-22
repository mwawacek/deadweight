import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { app, type BrowserWindow, ipcMain, protocol } from "electron";
import { SCAN_EVENT_CHANNEL } from "../shared/channels.ts";
import type { ScanUpdate } from "../shared/contract.ts";
import type { Backend } from "./backend.ts";
import { registerIpc } from "./ipc.ts";
import { installMenu } from "./menu.ts";
import { isDemo } from "./mode.ts";
import { APP_SCHEME, APP_URL, getDevOrigin, serveAsset } from "./protocol.ts";
import { createSession } from "./session.ts";
import { createWindow } from "./window.ts";

const RENDERER_DIR = join(import.meta.dirname, "../renderer");

const demo = isDemo();
let window: BrowserWindow | undefined;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true } },
]);

if (demo && !app.commandLine.hasSwitch("user-data-dir")) {
  // Apart from the real app, whose settings and running window it must not use.
  const profile = join(app.getPath("temp"), "deadweight-demo");
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error("Starting the app failed", error);
      app.exit(1);
    });
} else {
  app.quit();
}

async function start(): Promise<void> {
  const session = createSession({ ...(await loadBackend()), emit });
  const devOrigin = getDevOrigin(
    process.env.ELECTRON_RENDERER_URL,
    app.isPackaged,
  );
  protocol.handle(APP_SCHEME, ({ url }) => serveAsset(RENDERER_DIR, url));
  registerIpc({ ipcMain, session, demo, devOrigin });
  installMenu();
  window = createWindow(devOrigin ?? APP_URL, devOrigin);
  window.on("closed", () => session.dispose());
}

/** Imported on demand, so that the demo never loads the way to the real disk. */
async function loadBackend(): Promise<Backend> {
  if (demo) {
    const { createDemo, DEMO_HOME } = await import("./demo.ts");
    return { home: DEMO_HOME, ...createDemo() };
  }
  const { createSystem } = await import("./system.ts");
  return createSystem();
}

function emit(update: ScanUpdate): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send(SCAN_EVENT_CHANNEL, update);
}
