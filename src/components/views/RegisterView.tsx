import React, { useState } from "react";
import { useUIStore } from "../../store/ui-store.js";
import { Input } from "../ui/Input.js";
import { Button } from "../ui/Button.js";
import { AuthLayout, authLink } from "../layout/AuthLayout.js";
import { roleLabel } from "../../lib/format.js";
import { Alert } from "../ui/Alert.js";

export function RegisterView() {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const navigate = useUIStore((s) => s.navigate);

  const getParamFromHash = (name: string) => {
    const hash = window.location.hash;
    const match = hash.match(new RegExp(`[?&]${name}=([^&]*)`));
    return match ? decodeURIComponent(match[1]) : null;
  };

  const inviteToken = getParamFromHash("inviteToken") || "";
  
  const [inviteData, setInviteData] = useState<any>(null);
  const [isInviteValidating, setIsInviteValidating] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  React.useEffect(() => {
    if (!inviteToken) return;
    setIsInviteValidating(true);
    fetch(`/api/invitations/validate/${inviteToken}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.valid === false || data.error) {
          setInviteError(data.error || `Invitation is no longer valid (${data.reason || "expired"}).`);
        } else {
          setInviteData(data.invite);
          if (data.invite.email) setEmail(data.invite.email);
        }
      })
      .catch(() => setInviteError("Failed to verify invitation."))
      .finally(() => setIsInviteValidating(false));
  }, [inviteToken]);

  const isInvitation = !!inviteToken || !!inviteData;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !username || !email || !password) {
      setError("All fields are required.");
      return;
    }
    if (inviteToken && inviteError) {
      setError("Cannot register with an invalid invitation link.");
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, username, email, password,
          inviteToken: inviteToken || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Registration failed.");
      setSuccess(data.message || "Registration successful.");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  if (success) {
    return (
      <AuthLayout title={isInvitation ? "Account activated!" : "Request submitted!"} note={success}>
        <Button size="lg" className="w-full" onClick={() => navigate("login")}>Go to sign in</Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={isInvitation ? "Accept your invitation" : "Request access"} note={isInvitation ? "Your account is ready to use as soon as you create it." : "An administrator will review your request."} back>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Alert message={error} />
        <Alert message={inviteError} />
        {isInviteValidating && <p role="status" className="text-sm text-muted">Checking your invitation…</p>}
        {inviteData && !inviteError && <Alert type="success" message={<>You are joining {inviteData.workspaceName && <><strong>{inviteData.workspaceName}</strong> </>}as <strong>{roleLabel(inviteData.role)}</strong>{inviteData.teamName && <> in <strong>{inviteData.teamName}</strong></>}.</>} />}
        <Input id="reg-name" label="Full name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
        <Input id="reg-username" label="Username" value={username} onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ""))} hint="3 to 20 characters: letters, numbers, dots, hyphens and underscores." autoComplete="username" autoCapitalize="none" required />
        <Input id="reg-email" label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        <Input id="reg-pass" label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 8 characters." autoComplete="new-password" minLength={8} required />
        <Button type="submit" size="lg" className="w-full" isLoading={isLoading}>{isInvitation ? "Create account" : "Send request"}</Button>
      </form>
      {inviteToken && !inviteError && <p className="mt-6 text-center text-sm text-muted">Have an account already? <a href={`#/login?inviteToken=${encodeURIComponent(inviteToken)}`} className={authLink}>Sign in to join</a></p>}
    </AuthLayout>
  );
}
