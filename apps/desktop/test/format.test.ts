import { describe, expect, it } from "vitest";
import { formatBytes } from "../src/renderer/src/format.ts";

describe("formatBytes", () => {
  it("follows the language", () => {
    expect(formatBytes(1_500_000_000, "de")).toBe("1,5 GB");
    expect(formatBytes(1_500_000_000, "en")).toBe("1.5 GB");
  });

  it("picks a decimal unit", () => {
    expect(formatBytes(0, "en")).toBe("0 KB");
    expect(formatBytes(1, "en")).toBe("1 KB");
    expect(formatBytes(42_400, "en")).toBe("42 KB");
    expect(formatBytes(238_000_000, "en")).toBe("238 MB");
    expect(formatBytes(2_000_000_000, "de")).toBe("2,0 GB");
  });

  it("moves to the next unit instead of showing 1,000", () => {
    expect(formatBytes(999_600, "en")).toBe("1 MB");
    expect(formatBytes(999_600_000, "en")).toBe("1.0 GB");
  });
});
