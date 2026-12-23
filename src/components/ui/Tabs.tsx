import { cx } from "../../lib/cx.js";

interface TabsProps<T extends string> { label: string; value: T; onChange: (value: NoInfer<T>) => void; tabs: { value: NoInfer<T>; label: string; count?: number }[] }

export function Tabs<T extends string>({ label, value, onChange, tabs }: TabsProps<T>) {
  return (
    <div className="max-w-full overflow-x-auto">
      <div role="group" aria-label={label} className="flex w-max gap-1 rounded-control bg-line p-1">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            aria-pressed={t.value === value}
            onClick={() => onChange(t.value)}
            className={cx("h-8 rounded-md focus-visible:-outline-offset-2 px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150", t.value === value ? "bg-surface text-primary-700" : "text-muted hover:text-ink")}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 text-xs text-muted">{t.count}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
