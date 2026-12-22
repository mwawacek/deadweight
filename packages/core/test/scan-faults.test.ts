import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Measure from "../src/measure.ts";
import { scan } from "../src/scan.ts";
import type { ScanEvent } from "../src/types.ts";
import { makeHome } from "./fixtures.ts";

vi.mock("../src/measure.ts", async (importOriginal) => {
  const real = await importOriginal<typeof Measure>();
  return {
    measure: async (...args: Parameters<typeof real.measure>) => {
      if (args[0].endsWith("broken")) throw new TypeError("unexpected");
      return real.measure(...args);
    },
  };
});

let fixture: Awaited<ReturnType<typeof makeHome>>;

beforeEach(async () => {
  fixture = await makeHome();
});

afterEach(async () => {
  await fixture.cleanup();
});

describe("scan with an unexpected error", () => {
  it("fails that category only", async () => {
    await fixture.file("Library/Caches/broken", 1);
    await fixture.file("Library/Logs/fine", 1_048_576);
    const events: ScanEvent[] = [];
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const results = await scan({
      home: fixture.home,
      now: Date.now(),
      onEvent: (event) => events.push(event),
    });

    expect(results[0]).toEqual({
      status: "failed",
      categoryId: "caches",
      code: "unknown",
      path: fixture.home,
    });
    expect(results[1]).toMatchObject({ status: "done", items: [{}] });
    expect(log).toHaveBeenCalledWith(
      "Scanning caches failed",
      expect.any(TypeError),
    );
    expect(events).toContainEqual({ type: "finished", result: results[0] });
  });
});
