export function isDemo(): boolean {
  return process.env.DEADWEIGHT_DEMO === "1";
}
