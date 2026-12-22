import { type CollectContext, collect } from "./collect.ts";
import { reconcile } from "./reconcile.ts";
import {
  CATEGORY_IDS,
  type CategoryId,
  type CategoryResult,
  type ScanEvent,
} from "./types.ts";

/** Their finds can overlap one another, so they are only shown together. */
const OVERLAPPING: CategoryId[] = ["modules", "downloads", "large"];

export interface ScanContext extends CollectContext {
  onEvent(event: ScanEvent): void;
}

/** Scans all categories and resolves to them in the order of CATEGORY_IDS. */
export async function scan(ctx: ScanContext): Promise<CategoryResult[]> {
  const { signal } = ctx;
  signal?.throwIfAborted();

  function emit(event: ScanEvent): void {
    if (!signal?.aborted) ctx.onEvent(event);
  }

  async function attempt(categoryId: CategoryId): Promise<CategoryResult> {
    try {
      return await collect(categoryId, ctx);
    } catch (error) {
      signal?.throwIfAborted();
      // A defect in one category must not cost the user all the others.
      console.error(`Scanning ${categoryId} failed`, error);
      return { status: "failed", categoryId, code: "unknown", path: ctx.home };
    }
  }

  function finish(results: CategoryResult[]): CategoryResult[] {
    for (const result of results) emit({ type: "finished", result });
    return results;
  }

  for (const categoryId of CATEGORY_IDS) {
    emit({ type: "started", categoryId });
  }

  const separate = CATEGORY_IDS.filter((id) => !OVERLAPPING.includes(id));
  const [single, together] = await Promise.all([
    Promise.all(separate.map(async (id) => finish([await attempt(id)]))),
    Promise.all(OVERLAPPING.map(attempt)).then((results) =>
      finish(reconcile(results)),
    ),
  ]);
  signal?.throwIfAborted();

  const order = (result: CategoryResult) =>
    CATEGORY_IDS.indexOf(result.categoryId);
  return [...single.flat(), ...together].sort((a, b) => order(a) - order(b));
}
