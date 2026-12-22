/** Order is priority: a path matched by two categories belongs to the earlier one. */
export const CATEGORY_IDS = [
  "caches",
  "logs",
  "xcode",
  "dev",
  "modules",
  "downloads",
  "large",
] as const;

export type CategoryId = (typeof CATEGORY_IDS)[number];

/**
 * "safe" categories mostly hold what is regenerated on demand; an item that may
 * hold more is not preselected. "check" items need a look by the user.
 */
export type Risk = "safe" | "check";

export const CATEGORY_RISK: Record<CategoryId, Risk> = {
  caches: "safe",
  logs: "safe",
  xcode: "safe",
  dev: "safe",
  modules: "check",
  downloads: "check",
  large: "check",
};

export interface ScanItem {
  id: string;
  categoryId: CategoryId;
  path: string;
  root: string;
  bytes: number;
  incomplete: boolean;
  preselected: boolean;
  identity: { dev: bigint; ino: bigint };
}

export type CategoryResult =
  | {
      status: "done";
      categoryId: CategoryId;
      items: ScanItem[];
      unreadable: string[];
    }
  | {
      status: "failed";
      categoryId: CategoryId;
      code: "access-denied" | "unknown";
      path: string;
    };

export type ScanEvent =
  | { type: "started"; categoryId: CategoryId }
  | { type: "finished"; result: CategoryResult };

export const MIN_ITEM_BYTES = 1_048_576;
export const LARGE_FILE_BYTES = 500_000_000;
