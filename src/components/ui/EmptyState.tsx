import React from "react";
import { cx } from "../../lib/cx.js";

export function EmptyState({ icon: Icon, title, subtitle, action, compact }: { icon: React.ElementType; title: string; subtitle?: React.ReactNode; action?: React.ReactNode; compact?: boolean }) {
  return (
    <div className={cx("flex flex-col items-center justify-center px-4 text-center", compact ? "py-4" : "py-12")}>
      <span className="mb-3 inline-flex size-10 items-center justify-center rounded-tile bg-surface-muted text-muted"><Icon className="size-5" aria-hidden="true" /></span>
      <p className="font-semibold">{title}</p>
      {subtitle && <p className="mt-1 max-w-sm text-xs font-medium text-muted">{subtitle}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
