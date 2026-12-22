const KEY = "deadweight.scanned";

/** From the second start on, the app scans without being asked. */
export const hasScannedBefore = () => localStorage.getItem(KEY) !== null;

export const rememberScan = () => localStorage.setItem(KEY, "1");
