import { Users } from "lucide-react";
import { cx } from "../../lib/cx.js";

const SIZES = { sm: "size-6 text-tag", md: "size-8 text-xs", lg: "size-10 text-sm" };

/** A person's initials, or a team symbol. The name is a tooltip; show it as text nearby where it matters. */
export function Avatar({ name, size = "sm", team, className }: { name: string; size?: keyof typeof SIZES; team?: boolean; className?: string }) {
  const initials = name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span title={name} className={cx("inline-flex shrink-0 items-center justify-center rounded-full bg-line font-semibold text-ink", SIZES[size], className)}>
      {team ? <Users className="size-1/2" aria-hidden="true" /> : <span aria-hidden="true">{initials || "?"}</span>}
      <span className="sr-only">{name}</span>
    </span>
  );
}

export function AvatarGroup({ people, max = 4, empty = "Unassigned" }: { people: { name: string; team?: boolean }[]; max?: number; empty?: string }) {
  if (people.length === 0) return <span className="text-xs text-muted">{empty}</span>;
  return (
    <span className="flex gap-0.5">
      {people.slice(0, max).map((p, i) => <Avatar key={i} name={p.name} team={p.team} />)}
      {people.length > max && <span className="inline-flex size-6 items-center justify-center rounded-full bg-line text-tag font-semibold">+{people.length - max}</span>}
    </span>
  );
}
