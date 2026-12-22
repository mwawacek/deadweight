import type {
  CategoryId,
  CategoryResult,
  VerifyFailure,
} from "@deadweight/core";

export type Result<T, E extends string> =
  { ok: true; value: T } | { ok: false; code: E };

/** A scan item as the UI sees it. Paths are for display only. */
export interface ItemView {
  id: string;
  name: string;
  displayPath: string;
  bytes: number;
  incomplete: boolean;
  preselected: boolean;
}

export type CategoryView =
  | {
      status: "done";
      categoryId: CategoryId;
      items: ItemView[];
      unreadable: string[];
    }
  | Extract<CategoryResult, { status: "failed" }>;

export type ScanUpdate =
  | { scanId: string; type: "started"; categoryId: CategoryId }
  | { scanId: string; type: "finished"; category: CategoryView }
  | { scanId: string; type: "completed" };

export type TrashOutcome = { itemId: string } & (
  | { ok: true }
  | { ok: false; code: VerifyFailure | "unknown-item" | "trash-failed" }
);

export interface DeadweightApi {
  /** No update of the scan is sent before this has resolved. */
  startScan(): Promise<Result<{ scanId: string }, "busy">>;
  onScanEvent(cb: (u: ScanUpdate) => void): () => void;
  trashItems(
    scanId: string,
    itemIds: string[],
  ): Promise<Result<TrashOutcome[], "busy" | "stale-scan" | "invalid-input">>;
  revealItem(
    scanId: string,
    itemId: string,
  ): Promise<Result<null, "stale-scan" | "unknown-item" | "invalid-input">>;
  emptyTrash(): Promise<
    Result<null, "busy" | "automation-denied" | "nothing-visible" | "failed">
  >;
  getDiskUsage(): Promise<
    Result<{ totalBytes: number; freeBytes: number }, "failed">
  >;
  openPrivacySettings(): Promise<Result<null, "failed">>;
  getAppInfo(): Promise<{ demo: boolean }>;
}
