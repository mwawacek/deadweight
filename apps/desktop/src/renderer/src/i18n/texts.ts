import type { CategoryId, Risk } from "@deadweight/core/types";
import type { DeadweightApi } from "../../../shared/contract.ts";
import type { ItemFailure } from "../state.ts";

/** The error codes a method of the API can answer with. */
export type ErrorCode<Method extends keyof DeadweightApi> = Extract<
  Awaited<ReturnType<DeadweightApi[Method]>>,
  { ok: false }
>["code"];

/** Everything the interface says. Sizes arrive formatted. */
export interface Texts {
  header: {
    disk: string;
    /** Stands between the two sizes. */
    freeOf: string;
    diskFailed: string;
    firstScan: string;
    scanAgain: string;
    scanning: string;
    progress(finished: number, total: number): string;
    demo: string;
  };
  welcome: string;
  categories: Record<CategoryId, { name: string; hint: string }>;
  risk: Record<Risk, string>;
  category: {
    selectAll(name: string): string;
    measuring: string;
    waiting: string;
    empty: string;
    nothingFound: string;
    nothingLeft: string;
    /** Stands before a size. */
    upTo: string;
    locked: string;
    failed: string;
    partial: string;
    lockedDetail(path: string): string;
    failedDetail(path: string): string;
    partialDetail(count: number): string;
    openPrivacySettings: string;
  };
  item: {
    incomplete: string;
    reveal: string;
    revealNamed(name: string): string;
    notMoved: Record<ItemFailure, string>;
  };
  selection: {
    none: string;
    count(count: number, size: string): string;
    moving(count: number): string;
    emptying: string;
    scanFirst: string;
    pickSomething: string;
    recoverable: string;
    trash: string;
    emptyTrash: string;
  };
  trashDialog: {
    title(count: number): string;
    /** How many items of one category are selected. */
    items(count: number): string;
    /** `incomplete`: whether some of the sizes are only a minimum. */
    text(size: string, incomplete: boolean): string;
  };
  emptyDialog: { title: string; text: string; confirm: string };
  cancel: string;
  result: {
    scanned(count: number, size: string): string;
    allLocked: string;
    scanFailed: string;
    moved(count: number, size: string): string;
    freeSpace: string;
    notMoved(count: number): string;
    emptied: string;
  };
  errors: {
    startScan: Record<ErrorCode<"startScan">, string>;
    trashItems: Record<ErrorCode<"trashItems">, string>;
    /** The call broke off, so nobody knows how far it got. */
    trashInterrupted: string;
    revealItem: Record<ErrorCode<"revealItem">, string>;
    emptyTrash: Record<ErrorCode<"emptyTrash">, string>;
    openPrivacySettings: Record<ErrorCode<"openPrivacySettings">, string>;
    unexpected: string;
  };
}

/** Picks the word form that fits a number. */
export function createPlural(locale: string) {
  const rules = new Intl.PluralRules(locale);
  return (count: number, one: string, other: string): string =>
    rules.select(count) === "one" ? one : other;
}
