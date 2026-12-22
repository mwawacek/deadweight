import { describe, expect, it } from "vitest";
import { createLimiter } from "../src/limit.ts";

describe("createLimiter", () => {
  it("runs at most the given number of tasks, in order", async () => {
    const limit = createLimiter(2);
    const started: number[] = [];
    let running = 0;
    let peak = 0;

    const results = await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        limit(async () => {
          started.push(i);
          peak = Math.max(peak, ++running);
          await new Promise(setImmediate);
          running--;
          return i;
        }),
      ),
    );

    expect(results).toEqual([0, 1, 2, 3, 4]);
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
  });

  it("frees the slot of a failed task", async () => {
    const limit = createLimiter(1);

    const failed = limit(async () => {
      throw new Error("boom");
    });
    const next = limit(async () => "ran");

    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ran");
  });
});
