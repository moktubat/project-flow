import React, { useState, useEffect } from "react";
import { useUIStore } from "../../store/ui-store.js";
import { Input } from "../ui/Input.js";
import { Button } from "../ui/Button.js";
import { AlertCircle, CheckCircle2, ArrowLeft, KeyRound } from "lucide-react";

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

    return (
        <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-4">
            <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
                <div className="absolute -top-40 -right-40 w-96 h-96 bg-[#0038BC]/5 rounded-full blur-3xl" />
                <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-[#EF8F00]/5 rounded-full blur-3xl" />
            </div>
            <div className="w-full max-w-sm relative">
                <button onClick={() => navigate("login")} className="flex items-center gap-1.5 text-sm text-[#737373] hover:text-[#111111] mb-6 transition-colors">
                    <ArrowLeft className="w-4 h-4" /> Back to sign in
                </button>
                <div className="text-center mb-6">
                    <div className="inline-flex items-center justify-center w-12 h-12 bg-[#0038BC] rounded-xl mb-3">
                        <KeyRound className="w-6 h-6 text-white" />
                    </div>
                    <h1 className="text-2xl font-bold text-[#111111]">{isResetMode ? "Set new password" : "Forgot password?"}</h1>
                    <p className="text-sm text-[#737373] mt-1">
                        {isResetMode ? "Enter your new password below." : "Enter your email and we'll send you a reset link."}
                    </p>
                </div>
                <div className="bg-white rounded-2xl border border-[#E8E8E8] shadow-sm p-6">
                    {success ? (
                        <div className="text-center space-y-4 py-4">
                            <div className="w-12 h-12 bg-green-50 border border-green-200 rounded-full flex items-center justify-center mx-auto">
                                <CheckCircle2 className="w-6 h-6 text-green-600" />
                            </div>
                            <div>
                                <p className="font-semibold text-[#111111]">Success!</p>
                                <p className="text-sm text-[#737373] mt-1">{success}</p>
                            </div>
                            <Button variant="primary" className="w-full justify-center" onClick={() => navigate("login")}>Go to sign in</Button>
                        </div>
                    ) : (
                        <form onSubmit={isResetMode ? handleResetSubmit : handleForgotSubmit} className="space-y-4">
                            {error && (
                                <div className="flex items-start gap-2.5 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700" role="alert">
                                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{error}</span>
                                </div>
                            )}
                            {!isResetMode ? (
                                <Input id="forgot-email" label="Work email" type="email" placeholder="jane@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
                            ) : (
                                <>
                                    <Input id="reset-pass" label="New password" type="password" placeholder="At least 8 characters" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
                                    <Input id="reset-confirm" label="Confirm new password" type="password" placeholder="Re-enter password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
                                </>
                            )}
                            <Button type="submit" variant="primary" className="w-full justify-center py-2.5" isLoading={isLoading}>
                                {isResetMode ? "Reset password" : "Send reset link"}
                            </Button>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
}