import type { DeadweightApi } from "./contract.ts";

type Invoked = Exclude<keyof DeadweightApi, "onScanEvent">;

export const INVOKE_CHANNELS = {
  startScan: "deadweight:start-scan",
  trashItems: "deadweight:trash-items",
  revealItem: "deadweight:reveal-item",
  emptyTrash: "deadweight:empty-trash",
  getDiskUsage: "deadweight:get-disk-usage",
  openPrivacySettings: "deadweight:open-privacy-settings",
  getAppInfo: "deadweight:get-app-info",
} as const satisfies Record<Invoked, string>;

export const SCAN_EVENT_CHANNEL = "deadweight:scan-event";
