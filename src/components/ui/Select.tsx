import React from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "../../lib/cx.js";
import { useFieldInfo } from "./Field.js";

/** Put it inside a Field for its label, or give it an aria-label. "compact" is for tables and filters. */
export function Select({ className, compact, children, ...props }: React.ComponentProps<"select"> & { compact?: boolean }) {
  return (
    <div className={cx("relative", className)}>
      <select {...useFieldInfo()} className={cx("field appearance-none truncate", compact ? "field-compact !pr-8" : "pr-9")} {...props}>{children}</select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
    </div>
  );
}
