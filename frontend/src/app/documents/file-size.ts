/** "182 KB", "1.2 MB": a file's size as people read it, in the user's language. */
export function fileSize(bytes: number, locale: string): string {
  const format = (value: number, unit: string) =>
    `${new Intl.NumberFormat(locale, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${unit}`;
  if (bytes < 1000) {
    return format(bytes, 'B');
  }
  if (bytes < 1_000_000) {
    return format(bytes / 1000, 'KB');
  }
  return format(bytes / 1_000_000, 'MB');
}
