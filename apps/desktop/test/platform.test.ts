import { statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMacPlatform } from "../src/main/platform.ts";

// Both are replaced entirely: nothing here may reach the real Trash.
const { shell, execFile } = vi.hoisted(() => ({
  shell: {
    trashItem: vi.fn(),
    showItemInFolder: vi.fn(),
    openExternal: vi.fn(),
  },
  execFile: vi.fn(),
}));
vi.mock("electron", () => ({ shell }));
vi.mock("node:child_process", () => ({ execFile }));

type Callback = (error: Error | null, stdout: string, stderr: string) => void;

function osascriptEnds(error: Error | null, stderr = ""): void {
  execFile.mockImplementation(
    (_file: string, _args: string[], callback: Callback) =>
      callback(error, "", stderr),
  );
}

const platform = createMacPlatform(tmpdir());
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("emptyTrash", () => {
  it("asks Finder without a shell and without a short timeout", async () => {
    osascriptEnds(null);
    expect(await platform.emptyTrash()).toEqual({ ok: true, value: null });
    expect(execFile).toHaveBeenCalledExactlyOnceWith(
      "/usr/bin/osascript",
      ["-e", expect.stringContaining('tell application "Finder"')],
      expect.any(Function),
    );
    const script: string = execFile.mock.calls[0]?.[1][1];
    // First of all, since counting the items may overlook hidden ones.
    expect(script).toMatch(/\btry\s+empty trash\s+on error\b/);
    // Every error is passed on; it only gets a number of its own if Finder was
    // allowed to answer and shows nothing in the Trash.
    expect(script.replace(/\s+/g, " ")).toContain(
      "on error errorText number errorNumber " +
        "if errorNumber is not -1743 and (count of items of trash) is 0 then " +
        "error errorText number 9001 " +
        "end if " +
        "error errorText number errorNumber " +
        "end try",
    );
    const seconds = Number(/with timeout of (\d+) seconds/.exec(script)?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(300);
  });

  it("recognizes a denied automation permission in any language", async () => {
    osascriptEnds(
      new Error("Command failed"),
      "0:9: execution error: Keine Berechtigung (-1743)\n",
    );
    expect(await platform.emptyTrash()).toEqual({
      ok: false,
      code: "automation-denied",
    });
  });

  it("does not claim success if Finder fails but shows no items", async () => {
    osascriptEnds(
      new Error("Command failed"),
      "0:9: execution error: Finder hat einen Fehler erhalten (9001)\n",
    );
    expect(await platform.emptyTrash()).toEqual({
      ok: false,
      code: "nothing-visible",
    });
    expect(log).toHaveBeenCalledOnce();
  });

  it.each(["execution error: Timed out (-1712)", "error -17431", ""])(
    "reports anything else as failed: %j",
    async (stderr) => {
      osascriptEnds(new Error("Command failed"), stderr);
      expect(await platform.emptyTrash()).toEqual({
        ok: false,
        code: "failed",
      });
      expect(log).toHaveBeenCalledOnce();
    },
  );
});

describe("other calls", () => {
  it("hands paths to the shell", async () => {
    await platform.trash("/x/a");
    platform.reveal("/x/b");
    expect(shell.trashItem).toHaveBeenCalledExactlyOnceWith("/x/a");
    expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith("/x/b");
  });

  it("passes on that a move failed", async () => {
    shell.trashItem.mockRejectedValueOnce(new Error("no"));
    await expect(platform.trash("/x/a")).rejects.toThrow("no");
  });

  it("opens the Full Disk Access settings", async () => {
    await platform.openPrivacySettings();
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
    );
  });

  it("reads the usage of the volume", async () => {
    const { blocks, bsize } = await statfs(tmpdir());
    const { totalBytes, freeBytes } = await platform.diskUsage();
    expect(totalBytes).toBe(blocks * bsize);
    expect(freeBytes).toBeGreaterThan(0);
    expect(freeBytes).toBeLessThan(totalBytes);
  });
});
