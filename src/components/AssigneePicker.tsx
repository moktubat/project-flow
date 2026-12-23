/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Searchable assignee picker shared by the New Task panel (ProjectDetailsView)
 * and the Task Details sidebar. Supports individual users AND teams, and
 * pins previously-used assignees (from project.recentAssignees) to the top.
 */
import { useState, useMemo } from "react";
import { Search, X, Users as UsersIcon } from "lucide-react";
import { User } from "../types/index.js";

interface TeamLite { id: string; name: string; }

interface AssigneePickerProps {
    users: User[];
    teams: TeamLite[];
    selected: { userId?: string; teamId?: string }[];
    onChange: (next: { userId?: string; teamId?: string }[]) => void;
    /** What the choice is for, read out by screen readers. */
    label?: string;
    recentIds?: string[]; // project.recentAssignees — most-recent-first
}

export function AssigneePicker({ users, teams, selected, onChange, recentIds = [], label = "People and teams" }: AssigneePickerProps) {
    const [query, setQuery] = useState("");

    const isSelectedUser = (id: string) => selected.some((s) => s.userId === id);
    const isSelectedTeam = (id: string) => selected.some((s) => s.teamId === id);

    const toggleUser = (id: string) =>
        onChange(isSelectedUser(id) ? selected.filter((s) => s.userId !== id) : [...selected, { userId: id }]);
    const toggleTeam = (id: string) =>
        onChange(isSelectedTeam(id) ? selected.filter((s) => s.teamId !== id) : [...selected, { teamId: id }]);

    // Build a combined, search-filtered, recency-sorted list of candidates.
    const { recentMatches, otherUserMatches, otherTeamMatches } = useMemo(() => {
        const q = query.trim().toLowerCase();

        const matchUser = (u: User) =>
            !q || u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
        const matchTeam = (t: TeamLite) => !q || t.name.toLowerCase().includes(q);

        const recentSet = new Set(recentIds);
        const recentUserList = users.filter((u) => recentSet.has(u.id) && matchUser(u));
        const recentTeamList = teams.filter((t) => recentSet.has(t.id) && matchTeam(t));

        // Order "recent" by their position in recentIds (most-recent-first).
        const recentMatches: ({ kind: "user"; item: User } | { kind: "team"; item: TeamLite })[] = recentIds
            .map((id) => {
                const u = recentUserList.find((x) => x.id === id);
                if (u) return { kind: "user" as const, item: u };
                const t = recentTeamList.find((x) => x.id === id);
                if (t) return { kind: "team" as const, item: t };
                return null;
            })
            .filter(Boolean) as any;

        const otherUserMatches = users.filter((u) => !recentSet.has(u.id) && matchUser(u));
        const otherTeamMatches = teams.filter((t) => !recentSet.has(t.id) && matchTeam(t));

        return { recentMatches, otherUserMatches, otherTeamMatches };
    }, [users, teams, query, recentIds]);

    const hasAnyResults =
        recentMatches.length > 0 || otherUserMatches.length > 0 || otherTeamMatches.length > 0;

    const row = (kind: "user" | "team", id: string, name: string, note: string) => {
        const checked = kind === "user" ? isSelectedUser(id) : isSelectedTeam(id);
        return (
            <label key={kind + id} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-control px-2 text-sm transition-colors hover:bg-line has-focus-visible:outline-2 has-focus-visible:outline-ink">
                <input type="checkbox" checked={checked} onChange={() => (kind === "user" ? toggleUser(id) : toggleTeam(id))} className="size-4 shrink-0 accent-primary-700 outline-none" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 text-xs text-muted">{note}</span>
            </label>
        );
    };
    const person = (u: User) => row("user", u.id, u.name, `@${u.username}`);
    const team = (t: TeamLite) => row("team", t.id, t.name, "Team");
    const heading = "px-2 pt-2 pb-1 text-xs font-medium text-muted";

    return (
        <div role="group" aria-label={label} className="space-y-2">
            <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search people and teams" placeholder="Search people and teams" className="field pl-9" />
            </div>
            {selected.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                    {selected.map((s) => {
                        const name = s.userId ? users.find((u) => u.id === s.userId)?.name ?? "Former member" : teams.find((t) => t.id === s.teamId)?.name ?? "Deleted team";
                        return (
                            <li key={s.userId ?? s.teamId} className="inline-flex items-center rounded-control bg-primary-100 pl-2.5 text-xs font-medium text-primary-800">
                                {s.teamId && <UsersIcon className="mr-1 size-3" aria-hidden="true" />}{name}
                                <button type="button" aria-label={`Remove ${name}`} onClick={() => (s.userId ? toggleUser(s.userId) : toggleTeam(s.teamId!))} className="inline-flex size-8 items-center justify-center rounded-control hover:bg-primary-200"><X className="size-3" aria-hidden="true" /></button>
                            </li>
                        );
                    })}
                </ul>
            )}
            <div className="max-h-48 overflow-y-auto rounded-tile bg-surface-muted p-2">
                {recentMatches.length > 0 && <><p className={heading}>Recent</p>{recentMatches.map((m) => (m.kind === "user" ? person(m.item) : team(m.item)))}</>}
                {otherTeamMatches.length > 0 && <><p className={heading}>Teams</p>{otherTeamMatches.map(team)}</>}
                {otherUserMatches.length > 0 && <><p className={heading}>People</p>{otherUserMatches.map(person)}</>}
                {!hasAnyResults && <p className="py-3 text-center text-xs text-muted">No matches</p>}
            </div>
        </div>
    );
}
