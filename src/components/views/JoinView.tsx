import { useState } from "react";
import { useApiQuery } from "../../lib/query-hooks.js";
import { apiSend } from "../../lib/api.js";
import { roleLabel } from "../../lib/format.js";
import { openWorkspace } from "../../lib/workspace.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { useUIStore } from "../../store/ui-store.js";
import { AuthLayout } from "../layout/AuthLayout.js";
import { Alert } from "../ui/Alert.js";
import { Button } from "../ui/Button.js";

/** An invitation link, opened by someone who is signed in already. */
export function JoinView({ token }: { token: string }) {
  usePageTitle("Join a workspace");
  const user = useUIStore((s) => s.user);
  const navigate = useUIStore((s) => s.navigate);
  const { data, isLoading, error: linkError } = useApiQuery<any>(["invitation", token], `/api/invitations/validate/${encodeURIComponent(token)}`, { select: (d) => d.invite, fallbackError: "The invitation could not be checked." });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const join = async () => {
    setBusy(true); setError(null);
    try { openWorkspace((await apiSend(`/api/invitations/${encodeURIComponent(token)}/accept`, "POST", {})).workspaceId); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <AuthLayout title={data ? `Join ${data.workspaceName ?? "this workspace"}` : "Join a workspace"} note={`You are signed in as ${user?.name ?? ""}.`}>
      <div className="space-y-4">
        <Alert message={error ?? linkError?.message ?? null} />
        {isLoading && <p role="status" className="text-sm text-muted">Checking your invitation…</p>}
        {data && <Alert type="success" message={<>You are joining as <strong>{roleLabel(data.role)}</strong>{data.teamName && <> in <strong>{data.teamName}</strong></>}.</>} />}
        {data && <Button size="lg" className="w-full" isLoading={busy} onClick={join}>Join workspace</Button>}
        <Button size="lg" variant="outline" className="w-full" onClick={() => navigate("dashboard")}>{data ? "Not now" : "Go to the dashboard"}</Button>
      </div>
    </AuthLayout>
  );
}
