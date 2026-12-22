import { CATEGORY_IDS, type CategoryId } from "@deadweight/core/types";
import type {
  CategoryView,
  ItemView,
  ScanUpdate,
  TrashOutcome,
} from "../../shared/contract.ts";

export type ItemFailure = Extract<TrashOutcome, { ok: false }>["code"];

export interface Item extends ItemView {
  selected: boolean;
  /** Why it could not be moved to the Trash the last time. */
  failure: ItemFailure | null;
}

type Done = Extract<CategoryView, { status: "done" }>;
type Failed = Extract<CategoryView, { status: "failed" }>;

export type Category =
  | { status: "idle" | "scanning" }
  | (Omit<Done, "items"> & {
      items: Item[];
      /** Whether there were items, but all of them have been moved. */
      emptied: boolean;
    })
  | Failed;

export interface AppState {
  /** The last scan that was started; updates of any other are ignored. */
  scanId: string | null;
  scanning: boolean;
  /**
   * How many items are on their way to the Trash, 0 if none. The selection
   * does not tell, as a running scan may add to it meanwhile.
   */
  movingCount: number;
  categories: Record<CategoryId, Category>;
}

export type Action =
  | { type: "scan-started"; scanId: string }
  | { type: "scan-update"; update: ScanUpdate }
  | { type: "toggle-item"; itemId: string }
  | { type: "toggle-category"; categoryId: CategoryId }
  | { type: "trash-started"; itemIds: string[] }
  | { type: "trash-finished"; outcomes: TrashOutcome[] };

const everyCategory = (
  status: "idle" | "scanning",
): AppState["categories"] => ({
  caches: { status },
  logs: { status },
  xcode: { status },
  dev: { status },
  modules: { status },
  downloads: { status },
  large: { status },
});

export const initialState: AppState = {
  scanId: null,
  scanning: false,
  movingCount: 0,
  categories: everyCategory("idle"),
};

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "scan-started":
      return {
        ...state,
        scanId: action.scanId,
        scanning: true,
        categories: everyCategory("scanning"),
      };
    case "scan-update":
      return applyUpdate(state, action.update);
    case "toggle-item":
      if (state.movingCount > 0) return state;
      return mapItems(state, (items) =>
        items.map((item) =>
          item.id === action.itemId
            ? { ...item, selected: !item.selected }
            : item,
        ),
      );
    case "toggle-category":
      if (state.movingCount > 0) return state;
      return mapItems(state, (items, categoryId) => {
        if (categoryId !== action.categoryId) return items;
        const selected = !items.every((item) => item.selected);
        return items.map((item) => ({ ...item, selected }));
      });
    case "trash-started": {
      const ids = new Set(action.itemIds);
      return {
        ...mapItems(state, (items) =>
          items.map((item) =>
            ids.has(item.id) ? { ...item, failure: null } : item,
          ),
        ),
        movingCount: ids.size,
      };
    }
    case "trash-finished":
      return {
        ...mapItems(state, (items) => applyOutcomes(items, action.outcomes)),
        movingCount: 0,
      };
  }
}

function applyUpdate(state: AppState, update: ScanUpdate): AppState {
  if (update.scanId !== state.scanId) return state;
  switch (update.type) {
    case "started":
      // All categories count as being measured from the start of the scan.
      return state;
    case "finished": {
      const { category } = update;
      return {
        ...state,
        categories: {
          ...state.categories,
          [category.categoryId]: toCategory(category),
        },
      };
    }
    case "completed":
      return { ...state, scanning: false };
  }
}

function toCategory(view: CategoryView): Category {
  if (view.status === "failed") return view;
  return {
    ...view,
    emptied: false,
    items: view.items.map((item) => ({
      ...item,
      selected: item.preselected,
      failure: null,
    })),
  };
}

/** Drops what is in the Trash now; the rest stays and is no longer selected. */
function applyOutcomes(items: Item[], outcomes: TrashOutcome[]): Item[] {
  const byId = new Map(outcomes.map((outcome) => [outcome.itemId, outcome]));
  return items.flatMap((item) => {
    const outcome = byId.get(item.id);
    if (!outcome) return [item];
    return outcome.ok
      ? []
      : [{ ...item, selected: false, failure: outcome.code }];
  });
}

function mapItems(
  state: AppState,
  change: (items: Item[], categoryId: CategoryId) => Item[],
): AppState {
  const categories = { ...state.categories };
  for (const id of CATEGORY_IDS) {
    const category = categories[id];
    if (category.status !== "done") continue;
    const items = change(category.items, id);
    // Items only ever go by being moved.
    const emptied =
      items.length === 0 && (category.emptied || category.items.length > 0);
    categories[id] = { ...category, items, emptied };
  }
  return { ...state, categories };
}

export function itemsOf(category: Category): Item[] {
  return category.status === "done" ? category.items : [];
}

export function allItems(state: AppState): Item[] {
  return CATEGORY_IDS.flatMap((id) => itemsOf(state.categories[id]));
}

export function totalBytes(items: readonly ItemView[]): number {
  return items.reduce((sum, { bytes }) => sum + bytes, 0);
}

export interface Selection {
  ids: string[];
  bytes: number;
  /** Whether some of the sizes are only a minimum. */
  incomplete: boolean;
  /** Only the categories in which something is selected. */
  categories: { id: CategoryId; count: number; bytes: number }[];
}

export function selection(state: AppState): Selection {
  const categories = CATEGORY_IDS.map((id) => ({
    id,
    items: itemsOf(state.categories[id]).filter((item) => item.selected),
  })).filter(({ items }) => items.length > 0);
  const items = categories.flatMap((category) => category.items);
  return {
    ids: items.map(({ id }) => id),
    bytes: totalBytes(items),
    incomplete: items.some((item) => item.incomplete),
    categories: categories.map(({ id, items }) => ({
      id,
      count: items.length,
      bytes: totalBytes(items),
    })),
  };
}

/** How many categories have a result, be it an error. */
export function finishedCount(state: AppState): number {
  return Object.values(state.categories).filter(
    ({ status }) => status === "done" || status === "failed",
  ).length;
}

/**
 * Why a finished scan has no result at all: "locked" if access was missing
 * everywhere, "error" if other things went wrong as well.
 */
export function scanFailure(state: AppState): "locked" | "error" | null {
  const categories = Object.values(state.categories);
  if (state.scanning || categories.some(({ status }) => status !== "failed")) {
    return null;
  }
  const locked = categories.every(
    (category) =>
      category.status === "failed" && category.code === "access-denied",
  );
  return locked ? "locked" : "error";
}

/** What happened to the items; needs the state from before they moved. */
export function summarizeTrash(state: AppState, outcomes: TrashOutcome[]) {
  const moved = new Set<string>();
  const failed = new Set<string>();
  for (const { itemId, ok } of outcomes) (ok ? moved : failed).add(itemId);
  return {
    moved: moved.size,
    bytes: totalBytes(allItems(state).filter(({ id }) => moved.has(id))),
    failed: failed.size,
    failedCategories: CATEGORY_IDS.filter((id) =>
      itemsOf(state.categories[id]).some((item) => failed.has(item.id)),
    ),
  };
}
