/**
 * Whether asking the server for the session makes sense. The session cookie itself cannot be read here, on purpose.
 * This only saves a request that is sure to be refused: the server decides who is signed in.
 */
export function mayBeSignedIn(): boolean {
  if (/(^|;\s*)signed_in=1(;|$)/.test(document.cookie)) return true;
  try { return localStorage.getItem("projectflow_user") !== null; } catch { return false; }
}
