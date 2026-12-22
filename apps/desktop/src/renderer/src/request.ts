import type { Result } from "../../shared/contract.ts";

/**
 * The main process answers failures it expects with a code. This turns any
 * other one, such as a lost connection to it, into a code as well.
 */
export async function request<T, E extends string>(
  answer: Promise<Result<T, E>>,
): Promise<Result<T, E | "unexpected">> {
  try {
    return await answer;
  } catch (error) {
    console.error("A request to the main process failed", error);
    return { ok: false, code: "unexpected" };
  }
}
