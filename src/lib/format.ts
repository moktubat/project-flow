/** "PROJECT_MANAGER" becomes "Project manager". */
export function roleLabel(role?: string): string {
  if (!role) return "";
  const text = role.toLowerCase().replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "2026-03-09" becomes "9 Mar 2026" (the year is left out when it is this year). */
export function formatDay(day?: string | null): string {
  if (!day) return "";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T00:00:00` : day);
  if (Number.isNaN(date.getTime())) return day;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}

/** Whole days from today: 0 is today, negative is in the past. */
export function daysUntil(day: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(`${day.slice(0, 10)}T00:00:00`).getTime() - today.getTime()) / 86_400_000);
}
export const isOverdue = (dueDate: string | undefined, status: string) => !!dueDate && status !== "Done" && daysUntil(dueDate) < 0;

/** Rounds away the noise of adding fractions, so 0.1 + 0.2 shows as 0.3. */
export const formatHours = (hours: number) => `${Math.round(hours * 100) / 100}h`;

/** Today as YYYY-MM-DD, by the clock of the person using the app. */
export const today = () => localDay(new Date());
/** The day a moment falls on, as YYYY-MM-DD, by the clock of the person using the app. */
export function localDay(at: string | Date): string { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
