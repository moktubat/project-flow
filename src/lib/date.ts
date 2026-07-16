export function formatDateTime(isoString?: string | null): string {
  if (!isoString) return "";
  return isoString.replace("T", " ").substring(0, 16);
}

export function formatTime(isoString?: string | null): string {
  if (!isoString) return "";
  return new Date(isoString).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}