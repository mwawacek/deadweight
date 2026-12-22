const KB = 1e3;
const MB = 1e6;
const GB = 1e9;

/** Decimal units, as Finder uses them. */
export function formatBytes(bytes: number, locale: string): string {
  const format = (value: number, digits: number) =>
    value.toLocaleString(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  // Compared after rounding, so that 999.6 MB reads "1.0 GB", not "1,000 MB".
  if (Math.round(bytes / MB) >= 1000) return `${format(bytes / GB, 1)} GB`;
  if (Math.round(bytes / KB) >= 1000) return `${format(bytes / MB, 0)} MB`;
  return `${format(bytes > 0 ? Math.max(bytes / KB, 1) : 0, 0)} KB`;
}
