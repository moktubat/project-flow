import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, FolderKanban, Search } from "lucide-react";
import { useProjects } from "../../hooks/useProjects.js";
import { useTasks } from "../../hooks/useTasks.js";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { useUIStore } from "../../store/ui-store.js";
import { cx } from "../../lib/cx.js";
import { StatusBadge } from "../ui/Badge.js";

/** Searches the projects and tasks this person can open. The server decides which those are. */
export function SearchDialog({ onClose }: { onClose: () => void }) {
  const navigate = useUIStore((s) => s.navigate);
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  useFocusTrap(ref, true, onClose);
  const { projects, isLoading: projectsLoading, error: projectsError } = useProjects();
  const { tasks, isLoading: tasksLoading, error: tasksError } = useTasks();

  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    return [
      ...projects.filter((p) => has(p.name)).slice(0, 6).map((p) => ({ path: `projects/${p.id}`, title: p.name, note: "Project", icon: FolderKanban, status: "" })),
      ...tasks.filter((t) => has(`${t.title} ${t.projectName ?? ""}`)).slice(0, 12).map((t) => ({ path: `tasks/${t.id}`, title: t.title, note: t.projectName ?? "Task", icon: CheckSquare, status: t.status as string })),
    ];
  }, [query, projects, tasks]);
  useEffect(() => { document.getElementById(`search-${index}`)?.scrollIntoView({ block: "nearest" }); }, [index]);

  const open = (path: string) => { onClose(); navigate(path); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (results.length) setIndex((index + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length); }
    if (e.key === "Enter" && results[index]) open(results[index].path);
  };
  const message = projectsError || tasksError ? "Search is not available right now." : projectsLoading || tasksLoading ? "Loading…" : !query.trim() ? "Type to find a project or task by name." : results.length === 0 ? "Nothing matches your search." : "";

  return (
    <div className="fixed inset-0 z-[70] flex animate-fade items-start justify-center bg-ink/40 p-4 pt-[10vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Search" className="flex max-h-[70vh] w-full max-w-xl animate-rise flex-col overflow-hidden rounded-card bg-surface shadow-float">
        <div className="flex items-center gap-3 border-b border-line px-5">
          <Search className="size-4 shrink-0 text-muted" aria-hidden="true" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setIndex(0); }} onKeyDown={onKeyDown} role="combobox" aria-expanded={results.length > 0} aria-controls="search-results" aria-activedescendant={results[index] ? `search-${index}` : undefined} aria-label="Search projects and tasks" placeholder="Search projects and tasks" className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none" />
          <kbd className="rounded border border-line px-1.5 py-0.5 font-sans text-xs text-muted">Esc</kbd>
        </div>
        {message && <p role="status" className="px-5 py-8 text-center text-sm text-muted">{message}</p>}
        <ul id="search-results" role="listbox" aria-label="Results" className={cx("overflow-y-auto p-2", !results.length && "hidden")}>
          {results.map((r, i) => (
            <li key={r.path} id={`search-${i}`} role="option" aria-selected={i === index} onClick={() => open(r.path)} onMouseMove={() => setIndex(i)} className={cx("flex cursor-pointer items-center gap-3 rounded-control px-3 py-2", i === index && "bg-surface-muted")}>
              <r.icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{r.title}</span><span className="block truncate text-xs text-muted">{r.note}</span></span>
              {r.status && <StatusBadge status={r.status} />}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
