import type { IpcMain } from "electron";
import { z } from "zod";
import { INVOKE_CHANNELS } from "../shared/channels.ts";
import type { DeadweightApi } from "../shared/contract.ts";
import { isTrustedSender } from "./protocol.ts";

const MAX_ITEMS = 1000;

const trashInput = z.tuple([z.uuid(), z.array(z.uuid()).max(MAX_ITEMS)]);
const revealInput = z.tuple([z.uuid(), z.uuid()]);

const INVALID_INPUT = { ok: false, code: "invalid-input" } as const;

/** Lets the window call the session, after checking who calls with what. */
export function registerIpc(deps: {
  ipcMain: Pick<IpcMain, "handle">;
  session: Omit<DeadweightApi, "onScanEvent" | "getAppInfo">;
  demo: boolean;
  devOrigin: string | undefined;
}): void {
  const { ipcMain, session, demo, devOrigin } = deps;

  function handle<Name extends keyof typeof INVOKE_CHANNELS>(
    name: Name,
    listener: (...args: unknown[]) => ReturnType<DeadweightApi[Name]>,
  ): void {
    ipcMain.handle(INVOKE_CHANNELS[name], (event, ...args: unknown[]) => {
      // Read right away: the frame may be gone after the first await.
      const frame = event.senderFrame;
      const trusted =
        frame !== null &&
        frame.parent === null &&
        isTrustedSender(frame.origin, devOrigin);
      if (!trusted) throw new Error("Untrusted sender");
      return listener(...args);
    });
  }

  handle("startScan", () => session.startScan());
  handle("trashItems", async (...args) => {
    const input = trashInput.safeParse(args);
    return input.success ? session.trashItems(...input.data) : INVALID_INPUT;
  });
  handle("revealItem", async (...args) => {
    const input = revealInput.safeParse(args);
    return input.success ? session.revealItem(...input.data) : INVALID_INPUT;
  });
  handle("emptyTrash", () => session.emptyTrash());
  handle("getDiskUsage", () => session.getDiskUsage());
  handle("openPrivacySettings", () => session.openPrivacySettings());
  handle("getAppInfo", async () => ({ demo }));
}
