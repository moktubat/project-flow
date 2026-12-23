import React, { useState, useEffect } from "react";
import { useUIStore } from "../../store/ui-store.js";
import { Input } from "../ui/Input.js";
import { Button } from "../ui/Button.js";
import { AuthLayout } from "../layout/AuthLayout.js";
import { Alert } from "../ui/Alert.js";

export function ForgotPasswordView() {
    const [email, setEmail] = useState("");
    const [token, setToken] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [isResetMode, setIsResetMode] = useState(false);
    const navigate = useUIStore((s) => s.navigate);

    useEffect(() => {
        const hash = window.location.hash;
        const match = hash.match(/[?&]token=([^&]*)/);
        if (match) {
            setToken(decodeURIComponent(match[1]));
            setIsResetMode(true);
        }
    }, []);

    const handleForgotSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsLoading(true); setError(null);
        try {
            const res = await fetch("/api/auth/forgot-password", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            setSuccess(data.message || "If an account exists, a reset link has been sent.");
        } catch (err: any) { setError(err.message); }
        finally { setIsLoading(false); }
    };

    const handleResetSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (newPassword !== confirmPassword) { setError("Passwords do not match."); return; }
        setIsLoading(true); setError(null);
        try {
            const res = await fetch("/api/auth/reset-password", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token, newPassword }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            setSuccess(data.message || "Password reset successfully.");
        } catch (err: any) { setError(err.message); }
        finally { setIsLoading(false); }
    };

    if (success) {
        return (
            <AuthLayout title={isResetMode ? "Password changed" : "Check your email"} note={success}>
                <Button size="lg" className="w-full" onClick={() => navigate("login")}>Go to sign in</Button>
            </AuthLayout>
        );
    }

    return (
        <AuthLayout title={isResetMode ? "Choose a new password" : "Forgot your password?"} note={isResetMode ? "You will be signed out on every device." : "Enter your email address and we will send you a link to choose a new one."} back>
            <form onSubmit={isResetMode ? handleResetSubmit : handleForgotSubmit} className="space-y-4">
                <Alert message={error} />
                {isResetMode ? (
                    <>
                        <Input id="reset-pass" label="New password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} hint="At least 8 characters." autoComplete="new-password" minLength={8} required />
                        <Input id="reset-confirm" label="New password again" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" required />
                    </>
                ) : (
                    <Input id="forgot-email" label="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus required />
                )}
                <Button type="submit" size="lg" className="w-full" isLoading={isLoading}>{isResetMode ? "Change password" : "Send reset link"}</Button>
            </form>
        </AuthLayout>
    );
}
