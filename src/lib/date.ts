/** "9 Mar 2026, 14:05" in the reader's own time zone. */
export function formatDateTime(isoString?: string | null): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  return Number.isNaN(date.getTime()) ? isoString : date.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
