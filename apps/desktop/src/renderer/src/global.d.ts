import type { DeadweightApi } from "../../shared/contract.ts";

declare global {
  interface Window {
    readonly deadweight: DeadweightApi;
  }
}
