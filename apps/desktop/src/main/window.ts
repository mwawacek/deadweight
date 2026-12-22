import { join } from "node:path";
import { app, BrowserWindow } from "electron";

/** The app's only window. It shows nothing but the page at `url`. */
export function createWindow(
  url: string,
  devOrigin: string | undefined,
): BrowserWindow {
  const window = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 640,
    minHeight: 480,
    title: "Deadweight",
    titleBarStyle: "hiddenInset",
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  window.once("ready-to-show", () => window.show());

  const { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-frame-navigate", (details) => {
    // Vite reloads the page when it cannot update it in place.
    const reload =
      devOrigin !== undefined && new URL(details.url).origin === devOrigin;
    if (!reload) details.preventDefault();
  });

  const { session } = webContents;
  session.setPermissionRequestHandler((_contents, _permission, decide) =>
    decide(false),
  );
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);

  // A failure also shows in did-fail-load, but this one names the reason.
  window.loadURL(url).catch((error: unknown) => {
    if (window.isDestroyed()) return;
    // The window may never have been shown, and nobody could quit the app then.
    console.error("Loading the page failed", error);
    app.exit(1);
  });
  return window;
}
