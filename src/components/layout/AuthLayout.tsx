import React from "react";
import { ArrowLeft } from "lucide-react";
import { Logo } from "./Logo.js";

/** The frame around sign-in, registration and password reset. */
export function AuthLayout({ title, note, back, children }: { title: string; note?: string; back?: boolean; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4 py-10">
      <div className="w-full max-w-[400px] animate-rise">
        <div className="mb-8 flex justify-center"><Logo large /></div>
        <section className="rounded-card bg-surface p-6 sm:p-8">
          <h1 className="text-xl font-semibold">{title}</h1>
          {note && <p className="mt-1 text-sm text-muted">{note}</p>}
          <div className="mt-6">{children}</div>
        </section>
        {back && <p className="mt-6 text-center"><a href="#/login" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"><ArrowLeft className="size-4" aria-hidden="true" />Back to sign in</a></p>}
      </div>
    </main>
  );
}
export const authLink = "font-medium text-primary-700 underline-offset-2 hover:underline";
