import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import React, { useEffect, useRef } from "react";
import { cx } from "../../lib/cx.js";

const TYPES = {
  error: { icon: AlertCircle, style: "bg-danger-100 text-danger-700" },
  success: { icon: CheckCircle2, style: "bg-success-100 text-success-800" },
  info: { icon: Info, style: "bg-warning-100 text-warning-800" },
};

export function Alert({ type = "error", message, className }: { type?: keyof typeof TYPES; message: React.ReactNode; className?: string }) {
  // An error at the top of a long form is no use if the person is at the bottom.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (type === "error" && message) box.current?.scrollIntoView({ block: "nearest" });
  }, [type, message]);
  if (!message) return null;
  const { icon: Icon, style } = TYPES[type];
  return (
    <div ref={box} role={type === "error" ? "alert" : "status"} className={cx("flex scroll-my-24 items-start gap-2 rounded-tile p-3 text-sm", style, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 break-words">{message}</div>
    </div>
  );
}
