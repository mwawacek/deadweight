import { app, Menu } from "electron";

/** The standard macOS menus; reloading and dev tools only for development. */
export function installMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "fileMenu" },
      { role: "editMenu" },
      ...(app.isPackaged ? [] : [{ role: "viewMenu" as const }]),
      { role: "windowMenu" },
    ]),
  );
}
