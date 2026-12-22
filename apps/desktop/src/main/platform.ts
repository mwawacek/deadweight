import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import { shell } from "electron";
import type { Result } from "../shared/contract.ts";

type EmptyTrashFailure = "automation-denied" | "nothing-visible" | "failed";

/** Everything the app does to the system; tests replace it as a whole. */
export interface Platform {
  trash(path: string): Promise<void>;
  reveal(path: string): void;
  emptyTrash(): Promise<Result<null, EmptyTrashFailure>>;
  diskUsage(): Promise<{ totalBytes: number; freeBytes: number }>;
  openPrivacySettings(): Promise<void>;
}

const FULL_DISK_ACCESS =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

// Scripts stop waiting for Finder after two minutes by default, too short for
// a full Trash. What Finder does if there is nothing to empty is not documented,
// and the count may leave out hidden items. So an error is never taken for
// success, but one without any visible items gets a number of its own.
const NOTHING_VISIBLE = 9001;
const EMPTY_TRASH = `
with timeout of 3600 seconds
  tell application "Finder"
    try
      empty trash
    on error errorText number errorNumber
      if errorNumber is not -1743 and (count of items of trash) is 0 then
        error errorText number ${NOTHING_VISIBLE}
      end if
      error errorText number errorNumber
    end try
  end tell
end timeout`;

export function createMacPlatform(home: string): Platform {
  return {
    trash: (path) => shell.trashItem(path),
    reveal: (path) => shell.showItemInFolder(path),
    emptyTrash: () =>
      new Promise((resolve) => {
        execFile(
          "/usr/bin/osascript",
          ["-e", EMPTY_TRASH],
          (error, _stdout, stderr) => {
            if (!error) return resolve({ ok: true, value: null });
            const code = emptyTrashFailure(stderr);
            if (code !== "automation-denied") {
              console.error("Emptying the Trash failed", error);
            }
            resolve({ ok: false, code });
          },
        );
      }),
    async diskUsage() {
      const { blocks, bavail, bsize } = await statfs(home);
      return { totalBytes: blocks * bsize, freeBytes: bavail * bsize };
    },
    openPrivacySettings: () => shell.openExternal(FULL_DISK_ACCESS),
  };
}

/** The message is localized, only the number at its end is reliable. */
function emptyTrashFailure(stderr: string): EmptyTrashFailure {
  if (stderr.includes("(-1743)")) return "automation-denied";
  return stderr.includes(`(${NOTHING_VISIBLE})`) ? "nothing-visible" : "failed";
}
