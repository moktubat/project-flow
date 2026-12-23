import React, { useState } from "react";
import { useUIStore } from "../../store/ui-store.js";
import { Input } from "../ui/Input.js";
import { Button } from "../ui/Button.js";
import { invitationInAddress } from "../../lib/workspace.js";
import { AuthLayout, authLink } from "../layout/AuthLayout.js";
import { Alert } from "../ui/Alert.js";

export function LoginView() {
  const [usernameOrEmail, setUsernameOrEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setSession = useUIStore((s) => s.setSession);
  const navigate = useUIStore((s) => s.navigate);
  const invitation = invitationInAddress();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ usernameOrEmail, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setSession(data.user, data.workspace);
      if (invitation) { window.location.hash = `#/register?inviteToken=${encodeURIComponent(invitation)}`; useUIStore.getState().setPath("register"); }
      else navigate("dashboard");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout title="Sign in" note={invitation ? "Sign in to accept your invitation." : "Welcome back. Sign in to your workspace."}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Alert message={error} />
        <Input id="login-id" label="Username or email" value={usernameOrEmail} onChange={(e) => setUsernameOrEmail(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />
        <div>
          <Input id="login-pass" label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          <p className="mt-2 text-right text-xs"><a href="#/forgot-password" className={authLink}>Forgot your password?</a></p>
        </div>
        <Button type="submit" size="lg" className="w-full" isLoading={isLoading}>Sign in</Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">No account yet? <a href="#/register" className={authLink}>Request access</a></p>
    </AuthLayout>
  );
}
