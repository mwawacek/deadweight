import { describe, expect, it } from "vitest";
import {
  CATEGORY_IDS,
  CATEGORY_RISK,
  LARGE_FILE_BYTES,
  MIN_ITEM_BYTES,
} from "../src/types.ts";

describe("categories", () => {
  it("are listed in priority order", () => {
    expect(CATEGORY_IDS).toEqual([
      "caches",
      "logs",
      "xcode",
      "dev",
      "modules",
      "downloads",
      "large",
    ]);
  });

  it("assign a risk level to every category", () => {
    expect(CATEGORY_RISK).toEqual({
      caches: "safe",
      logs: "safe",
      xcode: "safe",
      dev: "safe",
      modules: "check",
      downloads: "check",
      large: "check",
    });
  });
});

describe("size thresholds", () => {
  it("ignore items below 1 MiB and call files large from 500 MB", () => {
    expect(MIN_ITEM_BYTES).toBe(1_048_576);
    expect(LARGE_FILE_BYTES).toBe(500_000_000);
  });
});
