import React from "react";
import { cx } from "../../lib/cx.js";

interface CardProps {
  icon?: React.ElementType;
  title?: React.ReactNode;
  /** Sits on the right of the title: a note, a link or a small button. */
  note?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  /** Lets rows run to the edges of the card. */
  flush?: boolean;
}

export function Card({ icon: Icon, title, note, children, className, flush }: CardProps) {
  return (
    <section className={cx("min-w-0 rounded-card bg-surface p-5", className)}>
      {title && (
        <header className="flex min-h-8 flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold">
            {Icon && <IconChip icon={Icon} />}
            <span className="min-w-0 break-words">{title}</span>
          </h2>
          {note && <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted">{note}</div>}
        </header>
      )}
      <div className={cx(title && !flush && "pt-4", flush && "-mx-5 -mb-5 overflow-hidden rounded-b-card")}>{children}</div>
    </section>
  );
}

export const IconChip = ({ icon: Icon }: { icon: React.ElementType }) => (
  <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-control bg-surface-muted text-primary"><Icon className="size-3.5" aria-hidden="true" /></span>
);

export function PageHeader({ title, note, children }: { title: React.ReactNode; note?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold break-words">{title}</h1>
        {note && <p className="mt-1 text-xs font-medium text-muted">{note}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
