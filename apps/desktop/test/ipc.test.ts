import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { registerIpc } from "../src/main/ipc.ts";
import { INVOKE_CHANNELS } from "../src/shared/channels.ts";

type Listener = Parameters<IpcMain["handle"]>[1];

const SCAN_ID = crypto.randomUUID();
const ITEM_ID = crypto.randomUUID();
const TRUSTED = { origin: "app://bundle", parent: null };

function setup(devOrigin?: string) {
  const listeners = new Map<string, Listener>();
  const session = {
    startScan: vi.fn(async () => ({
      ok: true as const,
      value: { scanId: SCAN_ID },
    })),
    trashItems: vi.fn(async () => ({ ok: true as const, value: [] })),
    revealItem: vi.fn(async () => ({ ok: true as const, value: null })),
    emptyTrash: vi.fn(async () => ({ ok: true as const, value: null })),
    getDiskUsage: vi.fn(async () => ({
      ok: true as const,
      value: { totalBytes: 2, freeBytes: 1 },
    })),
    openPrivacySettings: vi.fn(async () => ({
      ok: true as const,
      value: null,
    })),
  };
  registerIpc({
    ipcMain: {
      handle: (channel, listener) => void listeners.set(channel, listener),
    },
    session,
    demo: true,
    devOrigin,
  });
  /** Calls like Electron does: what the listener throws rejects the call. */
  async function invoke(
    channel: string,
    args: unknown[] = [],
    senderFrame: unknown = TRUSTED,
  ): Promise<unknown> {
    const listener = listeners.get(channel);
    if (!listener) throw new Error(`Nothing handles ${channel}`);
    return listener({ senderFrame } as IpcMainInvokeEvent, ...args);
  }
  const calls = () =>
    Object.values(session).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
  return { session, listeners, invoke, calls };
}

describe("registerIpc", () => {
  it("handles every channel and passes valid input on", async () => {
    const { session, listeners, invoke } = setup();
    expect([...listeners.keys()].sort()).toEqual(
      Object.values(INVOKE_CHANNELS).sort(),
    );

    await expect(invoke(INVOKE_CHANNELS.startScan)).resolves.toEqual({
      ok: true,
      value: { scanId: SCAN_ID },
    });
    await invoke(INVOKE_CHANNELS.trashItems, [SCAN_ID, [ITEM_ID]]);
    expect(session.trashItems).toHaveBeenCalledExactlyOnceWith(SCAN_ID, [
      ITEM_ID,
    ]);
    await invoke(INVOKE_CHANNELS.revealItem, [SCAN_ID, ITEM_ID]);
    expect(session.revealItem).toHaveBeenCalledExactlyOnceWith(
      SCAN_ID,
      ITEM_ID,
    );
    await invoke(INVOKE_CHANNELS.emptyTrash);
    await invoke(INVOKE_CHANNELS.getDiskUsage);
    await invoke(INVOKE_CHANNELS.openPrivacySettings);
    expect(session.emptyTrash).toHaveBeenCalledOnce();
    expect(session.getDiskUsage).toHaveBeenCalledOnce();
    expect(session.openPrivacySettings).toHaveBeenCalledOnce();
    await expect(invoke(INVOKE_CHANNELS.getAppInfo)).resolves.toEqual({
      demo: true,
    });
  });

  it.each([
    [INVOKE_CHANNELS.trashItems, []],
    [INVOKE_CHANNELS.trashItems, [SCAN_ID]],
    [INVOKE_CHANNELS.trashItems, [SCAN_ID, "/etc/passwd"]],
    [INVOKE_CHANNELS.trashItems, [SCAN_ID, ["/etc/passwd"]]],
    [INVOKE_CHANNELS.trashItems, ["latest", [ITEM_ID]]],
    [INVOKE_CHANNELS.trashItems, [SCAN_ID, [ITEM_ID], "extra"]],
    [INVOKE_CHANNELS.revealItem, [SCAN_ID]],
    [INVOKE_CHANNELS.revealItem, [SCAN_ID, "../x"]],
    [INVOKE_CHANNELS.revealItem, [null, ITEM_ID]],
  ])("rejects invalid input to %s: %j", async (channel, args) => {
    const { invoke, calls } = setup();
    await expect(invoke(channel, args)).resolves.toEqual({
      ok: false,
      code: "invalid-input",
    });
    expect(calls()).toBe(0);
  });

  it("moves at most 1000 items at once", async () => {
    const { session, invoke } = setup();
    const ids = Array.from({ length: 1001 }, () => crypto.randomUUID());
    await expect(
      invoke(INVOKE_CHANNELS.trashItems, [SCAN_ID, ids]),
    ).resolves.toEqual({ ok: false, code: "invalid-input" });
    expect(session.trashItems).not.toHaveBeenCalled();

    await invoke(INVOKE_CHANNELS.trashItems, [SCAN_ID, ids.slice(1)]);
    expect(session.trashItems).toHaveBeenCalledOnce();
  });

  it.each([
    ["a foreign page", { origin: "https://example.com", parent: null }],
    ["a frame inside the page", { origin: "app://bundle", parent: TRUSTED }],
    ["a frame that is gone", null],
    ["the dev server", { origin: "http://localhost:5173", parent: null }],
  ])("rejects calls from %s", async (_name, frame) => {
    const { invoke, calls } = setup();
    for (const channel of Object.values(INVOKE_CHANNELS)) {
      await expect(invoke(channel, [], frame)).rejects.toThrow("Untrusted");
    }
    expect(calls()).toBe(0);
  });

  it("accepts the dev server during development", async () => {
    const origin = "http://localhost:5173";
    const { invoke } = setup(origin);
    await expect(
      invoke(INVOKE_CHANNELS.getAppInfo, [], { origin, parent: null }),
    ).resolves.toEqual({ demo: true });
  });
});
