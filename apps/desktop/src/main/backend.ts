import type { Platform } from "./platform.ts";
import type { Scanner, Verifier } from "./session.ts";

/** What the app works on: the real system or the demo. */
export interface Backend {
  home: string;
  scanner: Scanner;
  verify: Verifier;
  platform: Platform;
}
