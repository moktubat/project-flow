import React, { useState, useEffect, useCallback, useRef } from "react";
import { useTask } from "../../hooks/useTask.js";
import { useComments } from "../../hooks/useComments.js";
import { useUIStore } from "../../store/ui-store.js";
import { Button } from "../ui/Button.js";
import { Input } from "../ui/Input.js";
import { MarkdownEditor } from "../editor/MarkdownEditor.js";
import { TimePicker } from "../ui/TimePicker.js";
import { SingleDatePicker } from "../ui/DateRangePicker.js";
import { User, Team, Task, SubTask } from "../../types/index.js";
import { AssigneePicker } from "../AssigneePicker.js";
import {
  ArrowLeft, Users, Clock, MessageSquare, GitMerge, AlertCircle,
  HelpCircle, CheckSquare, Plus, Trash2, CheckCircle2, Circle,
  Pencil, Check, X, Sparkles, Send, ChevronDown, Image as ImageIcon,
} from "lucide-react";
import DOMPurify from "dompurify";
import { generateWithGemini } from "@/src/lib/ai-generate.js";
import { apiFetch } from "@/src/lib/api.js";
import { renderMarkdownToHtml } from "@/src/lib/render-markdown.js";
import { ImageAttachments } from "../ImageAttachments.js";
import { formatDateTime } from "@/src/lib/date.js";
import { Spinner } from "../ui/Spinner.js";

// ─── Inline-editable title ────────────────────────────────────────────────────
function EditableTitle({
  value,
  onSave,
}: {
  value: string;
  onSave: (v: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const commit = async () => {
    if (draft.trim() && draft !== value) await onSave(draft.trim());
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex items-center gap-2 w-full">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") { setDraft(value); setEditing(false); }
          }}
          className="flex-1 text-lg font-semibold text-[#111111] border-b-2 border-[#0038BC] bg-transparent focus:outline-none py-0.5"
        />
        <button onClick={commit} className="p-1 text-green-600 hover:bg-green-50 rounded">
          <Check className="w-4 h-4" />
        </button>
        <button onClick={() => { setDraft(value); setEditing(false); }} className="p-1 text-slate-500 hover:bg-[#F4F4F4] rounded">
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 group">
      <h1 className="text-lg font-semibold text-[#111111] leading-snug">{value}</h1>
      <button
        onClick={() => { setDraft(value); setEditing(true); }}
        className="opacity-0 group-hover:opacity-100 p-1 text-[#A0A0A0] hover:text-[#0038BC] hover:bg-primary-light rounded transition-all mt-0.5"
        title="Edit title"
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

// ─── Sub-task list (fixed) ────────────────────────────────────────────────────
function SubTaskList({
  subTasks: initialSubTasks,
  onUpdate,
}: {
  subTasks: SubTask[];
  onUpdate: (sub: SubTask[]) => Promise<void>;
}) {
  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editVal, setEditVal] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [localSubTasks, setLocalSubTasks] = useState(initialSubTasks);

  useEffect(() => {
    setLocalSubTasks(initialSubTasks);
  }, [initialSubTasks]);

  const toggle = async (id: string) => {
    setSaving(true);
    const updated = localSubTasks.map((s) =>
      s.id === id ? { ...s, completed: !s.completed } : s
    );
    setLocalSubTasks(updated);
    await onUpdate(updated);
    setSaving(false);
  };

  const addSub = async () => {
    if (!newTitle.trim()) return;
    setSaving(true);
    const sub: SubTask = {
      id: `sub_${crypto.randomUUID()}`,
      title: newTitle.trim(),
      completed: false,
      createdAt: new Date().toISOString(),
    };
    const updated = [...localSubTasks, sub];
    setLocalSubTasks(updated);
    await onUpdate(updated);
    setNewTitle("");
    setAdding(false);
    setSaving(false);
  };

  const deleteS = async (id: string) => {
    setSaving(true);
    const updated = localSubTasks.filter((s) => s.id !== id);
    setLocalSubTasks(updated);
    await onUpdate(updated);
    setSaving(false);
  };

  const saveEdit = async (id: string) => {
    if (!editVal.trim()) return;
    setSaving(true);
    const updated = localSubTasks.map((s) => (s.id === id ? { ...s, title: editVal.trim() } : s));
    setLocalSubTasks(updated);
    await onUpdate(updated);
    setEditId(null);
    setSaving(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); addSub(); }
    if (e.key === "Escape") { setAdding(false); setNewTitle(""); }
  };

  // AI-generate subtask suggestions
  const handleAiSuggest = async () => {
    setAiGenerating(true);
    try {
      const existingTitles = localSubTasks.map((s) => `- ${s.title}`).join("\n");
      const text = await generateWithGemini(
        `Given these existing sub-tasks for a software development task:\n${existingTitles || "(none yet)"}\nSuggest 5 concise, actionable sub-tasks (each under 8 words). Return ONLY a plain list, one per line, no numbers or bullets.`
      );
      const suggestions = text.split("\n").filter((l) => l.trim()).slice(0, 5);
      const newSubs: SubTask[] = suggestions.map((title) => ({
        id: `sub_${crypto.randomUUID()}`,
        title: title.replace(/^[-*•]\s*/, "").trim(),
        completed: false,
        createdAt: new Date().toISOString(),
      }));
      const updated = [...localSubTasks, ...newSubs];
      setLocalSubTasks(updated);
      await onUpdate(updated);
    } catch (e: any) {
      alert("AI suggestion failed: " + e.message);
    } finally {
      setAiGenerating(false);
    }
  };

  const done = localSubTasks.filter((s) => s.completed).length;

  return (
    <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <CheckSquare className="w-3.5 h-3.5 text-slate-500" />
          <p className="text-sm font-medium text-[#111111]">
            Sub-tasks
            {localSubTasks.length > 0 && (
              <span className="ml-1.5 text-xs font-normal text-slate-500">
                {done}/{localSubTasks.length}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleAiSuggest}
            disabled={aiGenerating}
            className="flex items-center gap-1 text-xs text-[#EF8F00] hover:text-accent-hover font-medium px-2 py-1 bg-accent-light hover:bg-[#fde8b0] rounded-lg transition-colors disabled:opacity-50"
          >
            {aiGenerating ? (
              <div className="w-3 h-3 border-2 border-[#EF8F00] border-t-transparent rounded-full animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            AI suggest
          </button>
          <button
            onClick={() => setAdding(true)}
            className="flex items-center gap-1 text-xs text-[#0038BC] hover:underline font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
      </div>

      {localSubTasks.length > 0 && (
        <div className="w-full h-1.5 bg-[#EEEEEE] rounded-full mb-3">
          <div
            className="h-full bg-green-500 rounded-full transition-all duration-300"
            style={{ width: `${Math.round((done / localSubTasks.length) * 100)}%` }}
          />
        </div>
      )}

      {adding && (
        <div className="flex items-center gap-2 mb-3 p-2 bg-[#F7F8FA] border border-[#0038BC]/20 rounded-lg">
          <input
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Sub-task title… (Enter to add)"
            className="flex-1 bg-transparent text-sm text-[#111111] placeholder:text-[#A0A0A0] focus:outline-none"
          />
          <button
            onClick={addSub}
            disabled={saving || !newTitle.trim()}
            className="p-1.5 bg-[#0038BC] text-white rounded-lg hover:bg-primary-hover disabled:opacity-50 transition-colors"
          >
            {saving ? <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => { setAdding(false); setNewTitle(""); }}
            className="p-1.5 text-slate-500 hover:bg-[#EEEEEE] rounded-lg transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="space-y-1.5">
        {localSubTasks.map((s) =>
          editId === s.id ? (
            <div key={s.id} className="flex items-center gap-2 p-1.5 bg-[#F7F8FA] rounded-lg">
              <input
                autoFocus
                value={editVal}
                onChange={(e) => setEditVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveEdit(s.id);
                  if (e.key === "Escape") setEditId(null);
                }}
                className="flex-1 px-2.5 py-1.5 border border-[#0038BC] rounded-lg text-sm focus:outline-none bg-white"
              />
              <button onClick={() => saveEdit(s.id)} disabled={saving} className="p-1 text-green-600 hover:bg-green-50 rounded">
                <Check className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => setEditId(null)} className="p-1 text-slate-500 hover:bg-[#F4F4F4] rounded">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div key={s.id} className="flex items-center gap-2.5 group px-1 py-1 rounded-lg hover:bg-[#F7F8FA] transition-colors">
              <div className="flex items-center gap-2.5 w-full">
                <button
                  onClick={() => toggle(s.id)}
                  disabled={saving}
                  className={`shrink-0 transition-colors disabled:opacity-50 ${s.completed ? "text-green-500" : "text-[#D0D0D0] hover:text-[#A0A0A0]"}`}
                >
                  {s.completed ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />}
                </button>
                <span className={`flex-1 text-sm transition-all ${s.completed ? "line-through text-[#A0A0A0]" : "text-slate-600"}`}>
                  {s.title}
                </span>
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={() => { setEditVal(s.title); setEditId(s.id); }}
                    className="p-1 text-[#A0A0A0] hover:text-[#0038BC] hover:bg-primary-light rounded"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => deleteS(s.id)}
                    disabled={saving}
                    className="p-1 text-[#A0A0A0] hover:text-red-600 hover:bg-red-50 rounded disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* SUB-TASK IMAGES */}
              <div className="pl-6.5 mt-1.5">
                <ImageAttachments
                  compact
                  images={s.images ?? []}
                  onChange={async (next) => {
                    setSaving(true);
                    try {
                      await onUpdate(localSubTasks.map((t) => t.id === s.id ? { ...t, images: next } : t));
                    } catch (e) {
                    }
                    setSaving(false);
                  }}
                />
              </div>
            </div>
          )
        )}
        {localSubTasks.length === 0 && !adding && (
          <button
            onClick={() => setAdding(true)}
            className="w-full py-4 border-2 border-dashed border-[#E8E8E8] rounded-lg text-xs text-[#A0A0A0] hover:border-[#0038BC] hover:text-[#0038BC] transition-colors"
          >
            + Add a sub-task
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Comment item (editable) ────────
function CommentItem({
  comment,
  currentUserId,
  isAdmin,
  onEdit,
  onDelete,
  onToggleResolved,
}: {
  comment: any;
  currentUserId: string;
  isAdmin: boolean;
  onEdit: (id: string, content: string, images?: string[]) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onToggleResolved: (id: string, resolved: boolean) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.content);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [togglingResolved, setTogglingResolved] = useState(false);
  const isOwn = comment.userId === currentUserId;
  const canDelete = isOwn || isAdmin;
  const [images, setImages] = useState(comment.images ?? []);

  const handleSave = async () => {
    if (!draft.trim() && images.length === 0) return;
    setSaving(true);
    await onEdit(comment.id, draft, images);
    setSaving(false);
    setEditing(false);
  };

  const handleDelete = async () => {
    if (!confirm("Delete this comment? This cannot be undone.")) return;
    setDeleting(true);
    try {
      await onDelete(comment.id);
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleResolved = async () => {
    setTogglingResolved(true);
    try {
      await onToggleResolved(comment.id, !comment.resolved);
    } finally {
      setTogglingResolved(false);
    }
  };

  return (
    <div className={`p-3 border rounded-lg group ${comment.resolved ? "bg-green-50/50 border-green-200" : "bg-[#F7F8FA] border-[#E8E8E8]"}`}>
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-primary-light text-[#0038BC] text-xs font-medium flex items-center justify-center shrink-0">
            {comment.userName.charAt(0)}
          </div>
          <span className="text-sm font-medium text-[#111111]">{comment.userName}</span>
          <span className="text-xs text-slate-500 bg-[#EEEEEE] px-1.5 py-0.5 rounded">
            {comment.userRole}
          </span>
          {comment.resolved && (
            <span className="flex items-center gap-1 text-xs text-green-700 bg-green-100 px-1.5 py-0.5 rounded">
              <CheckCircle2 className="w-3 h-3" /> Resolved
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[#A0A0A0]">{formatDateTime(comment.createdAt)}</span>
          <button
            onClick={handleToggleResolved}
            disabled={togglingResolved}
            title={comment.resolved ? "Mark as unresolved" : "Mark as resolved"}
            className={`opacity-0 group-hover:opacity-100 p-1 rounded transition-all disabled:opacity-50 ${comment.resolved ? "text-green-600 hover:bg-green-100" : "text-[#A0A0A0] hover:text-green-600 hover:bg-green-50"}`}
          >
            {togglingResolved
              ? <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
              : <CheckCircle2 className="w-3.5 h-3.5" />}
          </button>
          {isOwn && !editing && (
            <button
              onClick={() => { setDraft(comment.content); setEditing(true); }}
              className="opacity-0 group-hover:opacity-100 p-1 text-[#A0A0A0] hover:text-[#0038BC] hover:bg-primary-light rounded transition-all"
            >
              <Pencil className="w-3 h-3" />
            </button>
          )}
          {canDelete && !editing && (
            <button
              onClick={handleDelete}
              disabled={deleting}
              className="opacity-0 group-hover:opacity-100 p-1 text-[#A0A0A0] hover:text-red-600 hover:bg-red-50 rounded transition-all disabled:opacity-50"
            >
              {deleting
                ? <div className="w-3 h-3 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
                : <Trash2 className="w-3 h-3" />}
            </button>
          )}
        </div>
      </div>

      {!editing && (
        <div
          className="text-sm text-slate-600 prose prose-sm max-w-none mb-2"
          dangerouslySetInnerHTML={{
            __html: DOMPurify.sanitize(
              renderMarkdownToHtml(comment.content).replace(
                /@(\w+)/g,
                "<span class='text-[#0038BC] font-medium'>@$1</span>"
              )
            ),
          }}
        />
      )}

      {!editing && images.length > 0 && (
        <div className="mt-2">
          <ImageAttachments compact images={images} onChange={() => { }} />
        </div>
      )}

      {editing && (
        <div className="space-y-2">
          <MarkdownEditor value={draft} onChange={setDraft} placeholder="Edit comment…" />
          <ImageAttachments images={images} onChange={async (next) => setImages(next)} label="Comment Images" compact />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" isLoading={saving} onClick={handleSave}>Save</Button>
            <Button size="sm" variant="outline" onClick={() => { setEditing(false); setDraft(comment.content); setImages(comment.images ?? []); }}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main view ────────────────────────────────────────────────────────────────
export function TaskDetailsView({ taskId }: { taskId: string }) {
  const { task, isLoading, error, refresh: reloadTask, updateTask, logHours, deleteTask } = useTask(taskId);
  const { comments, refresh: reloadComments, addComment } = useComments(taskId);
  const user = useUIStore((s) => s.user);
  const navigate = useUIStore((s) => s.navigate);

  const [users, setUsers] = useState<User[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [projTasks, setProjTasks] = useState<Task[]>([]);
  const [recentAssignees, setRecentAssignees] = useState<string[]>([]);
  const [depNoteDraft, setDepNoteDraft] = useState("");

  // Assign
  const [mentionInput, setMentionInput] = useState("");
  const [mentionResult, setMentionResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Time log
  const [hours, setHours] = useState("");
  const [logNote, setLogNote] = useState("");
  const [logStart, setLogStart] = useState("");
  const [logEnd, setLogEnd] = useState("");

  // Comment
  const [comment, setComment] = useState("");
  const [commBusy, setCommBusy] = useState(false);

  // Description editing
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState("");
  const [descSaving, setDescSaving] = useState(false);

  // AI description
  const [aiDescGenerating, setAiDescGenerating] = useState(false);

  useEffect(() => {
    Promise.all([
      apiFetch("/api/users"),
      apiFetch("/api/teams"),
    ]).then(async ([u, t]) => {
      if (u.ok) {
        const j = await u.json();
        const all = j.data ?? j;
        setUsers(all.filter((x: User) => x.status === "APPROVED"));
      }
      if (t.ok) {
        const j = await t.json();
        setTeams(j.data ?? j);
      }
    });
  }, []);

  useEffect(() => {
    if (!task?.projectId) return;
    apiFetch(`/api/tasks?projectId=${task.projectId}`)
      .then(async (r) => {
        if (!r.ok) return [];
        const j = await r.json();
        return j.data ?? j;
      })
      .then(setProjTasks);
  }, [task?.projectId]);

  useEffect(() => {
    if (!task?.projectId) return;
    apiFetch(`/api/projects/${task.projectId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((proj) => {
        if (!proj) return;
        setRecentAssignees(proj.recentAssignees ?? []);
      });
  }, [task?.projectId]);

  if (isLoading)
    return (
      <Spinner size="md" className="py-24" />
    );

  if (error || !task)
    return (
      <div className="p-4 bg-red-50 border border-red-200 rounded-xl">
        <p className="text-sm font-medium text-red-700 mb-1">Task not found</p>
        <p className="text-sm text-red-600">{error}</p>
        <Button onClick={() => navigate("projects")} variant="outline" size="sm" className="mt-3">Back</Button>
      </div>
    );

  const totalLogged = task.timeLogs.reduce((s, l) => s + l.hours, 0);
  const getName = (id: string) => {
    const user = users.find((u) => u.id === id);
    return user ? user.name : (id.startsWith("usr_") ? "Unknown user" : id);
  };
  const getTeamName = (id: string) => {
    const team = teams.find((t) => t.id === id);
    return team ? team.name : id;
  };

  const changeStatus = (v: any) => updateTask({ status: v }).catch((e: any) => alert(e.message));
  const changePriority = (v: any) => updateTask({ priority: v }).catch((e: any) => alert(e.message));
  const changeDueDate = (v: string) => v && updateTask({ dueDate: v }).catch((e: any) => alert(e.message));
  const changeEstHours = (v: string) => {
    const n = parseFloat(v);
    if (!isNaN(n) && n >= 0) updateTask({ estimatedHours: n }).catch((e: any) => alert(e.message));
  };

  const saveTitle = async (title: string) => {
    await updateTask({ title }).catch((e: any) => alert(e.message));
    reloadTask();
  };

  const handleDeleteTask = async () => {
    if (!confirm(`Delete "${task.title}"? It will be moved to Trash and permanently removed in 15 days.`)) return;
    try {
      await deleteTask();
      navigate(`projects/${task.projectId}`);
    } catch (e: any) {
      alert(e.message || "Failed to delete task.");
    }
  };

  const saveDesc = async () => {
    setDescSaving(true);
    await updateTask({ richTextDesc: DOMPurify.sanitize(descDraft) }).catch((e: any) => alert(e.message));
    setDescSaving(false);
    setEditingDesc(false);
    reloadTask();
  };

  const saveSubTasks = async (subTasks: SubTask[]) => {
    await updateTask({ subTasks } as any).catch((e: any) => alert(e.message));
    reloadTask();
  };

  // Time log with auto-calc from start/end
  const handleLogHours = async (e: React.FormEvent) => {
    e.preventDefault();
    let h = Number(hours);
    if (logStart && logEnd) {
      const diff =
        new Date(`2000-01-01T${logEnd}`).getTime() -
        new Date(`2000-01-01T${logStart}`).getTime();
      if (diff > 0) h = parseFloat((diff / 3600000).toFixed(2));
    }
    if (!h || h <= 0) { alert("Enter valid hours or pick start/end times."); return; }
    try {
      await logHours({
        hours: h,
        note: logNote || "Manual entry.",
        startTime: logStart || undefined,
        endTime: logEnd || undefined,
      });
      setHours(""); setLogNote(""); setLogStart(""); setLogEnd("");
    } catch (e: any) { alert(e.message); }
  };

  const unassign = async (id: string, isTeam = false) => {
    const list = task.assignees.filter((a) => (isTeam ? a.teamId !== id : a.userId !== id));
    try { await updateTask({ assignees: list }); reloadTask(); } catch (e: any) { alert(e.message); }
  };

  const addPersonDependency = async (who: { userId?: string; teamId?: string }, note?: string) => {
    const deps = [...(task.dependencies ?? []), { ...who, note: note || undefined }];
    try { await updateTask({ dependencies: deps as any }); reloadTask(); } catch (e: any) { alert(e.message); }
  };

  const removeDependency = async (depId: string) => {
    const deps = (task.dependencies ?? []).filter((d: any) => d.id !== depId);
    try { await updateTask({ dependencies: deps as any }); reloadTask(); } catch (e: any) { alert(e.message); }
  };

  const handleComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim()) return;
    setCommBusy(true);
    try {
      await addComment({ content: comment, images: [] });
      setComment("");
      reloadComments();
    } catch (e: any) { alert(e.message); }
    finally { setCommBusy(false); }
  };

  const handleEditComment = async (id: string, content: string, images?: string[]) => {
    try {
      const res = await apiFetch(`/api/comments/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: DOMPurify.sanitize(content),
          images: images ?? []
        }),
      });
      if (res.ok) {
        reloadComments();
      } else {
        alert("Failed to update comment.");
      }
    } catch {
      alert("Failed to update comment.");
    }
  };

  const isAdmin = user?.role === "SUPER_ADMIN" || user?.role === "ADMIN";

  const handleDeleteComment = async (id: string) => {
    try {
      const res = await apiFetch(`/api/comments/${id}`, { method: "DELETE" });
      if (res.ok) reloadComments();
      else { const d = await res.json().catch(() => ({})); alert(d.error || "Failed to delete comment."); }
    } catch { alert("Failed to delete comment."); }
  };

  const handleToggleCommentResolved = async (id: string, resolved: boolean) => {
    try {
      const res = await apiFetch(`/api/comments/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved }),
      });
      if (res.ok) reloadComments();
      else { const d = await res.json().catch(() => ({})); alert(d.error || "Failed to update comment."); }
    } catch { alert("Failed to update comment."); }
  };

  const SEL =
    "appearance-none px-3 py-1.5 pr-8 bg-white border border-[#D0D0D0] rounded-lg text-sm focus:outline-none focus:border-[#0038BC]";

  const subTasks: SubTask[] = (task as any).subTasks ?? [];

  // Derived: auto-computed hours when start+end selected
  const autoHours = logStart && logEnd ? (() => {
    const diff = new Date(`2000-01-01T${logEnd}`).getTime() - new Date(`2000-01-01T${logStart}`).getTime();
    return diff > 0 ? parseFloat((diff / 3600000).toFixed(2)) : null;
  })() : null;

  return (
    <div className="space-y-4">
      <button
        onClick={() => navigate(`projects/${task.projectId}`)}
        className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-[#111111] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" /> Back to project
      </button>

      {/* Header */}
      <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs bg-primary-light text-[#0038BC] px-2 py-0.5 rounded-md">
                {task.category}
              </span>
              <span className="text-xs text-[#A0A0A0]">{task.projectName}</span>
            </div>
            <EditableTitle value={task.title} onSave={saveTitle} />
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Status</label>
              <div className="relative">
                <select value={task.status} onChange={(e) => changeStatus(e.target.value)} className={SEL}>
                  {["To Do", "In Progress", "Review", "Done"].map((s) => <option key={s}>{s}</option>)}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[#A0A0A0] absolute top-1/2 -translate-y-1/2 right-3 pointer-events-none" />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Priority</label>
              <div className="relative">
                <select value={task.priority} onChange={(e) => changePriority(e.target.value)} className={SEL}>
                  {["Low", "Medium", "High", "Critical"].map((p) => <option key={p}>{p}</option>)}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[#A0A0A0] absolute top-1/2 -translate-y-1/2 right-3 pointer-events-none" />
              </div>
            </div>
            <button
              onClick={handleDeleteTask}
              className="p-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors self-end mb-0.5"
              title="Delete task"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Main column */}
        <div className="lg:col-span-2 space-y-4">
          {/* Description */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <CheckSquare className="w-3.5 h-3.5 text-slate-500" />
                <p className="text-sm font-medium text-[#111111]">Description</p>
              </div>
              <div className="flex items-center gap-2">
                {!editingDesc && (
                  <>
                    <button
                      onClick={async () => {
                        setDescDraft(task.richTextDesc || "");
                        setEditingDesc(true);
                        setAiDescGenerating(true);
                        try {
                          const t = await generateWithGemini(
                            `Write a task description for: "${task.title}" (${task.category}, ${task.priority} priority). 2 paragraphs, plain text.`
                          );
                          setDescDraft(t);
                        } catch { }
                        setAiDescGenerating(false);
                      }}
                      className="flex items-center gap-1 text-xs text-[#EF8F00] font-medium px-2 py-1 bg-accent-light hover:bg-[#fde8b0] rounded-lg transition-colors"
                    >
                      <Sparkles className="w-3 h-3" /> AI write
                    </button>
                    <button
                      onClick={() => { setDescDraft(task.richTextDesc || ""); setEditingDesc(true); }}
                      className="flex items-center gap-1 text-xs text-slate-500 hover:text-[#0038BC] hover:bg-primary-light px-2 py-1 rounded-lg transition-colors"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                  </>
                )}
              </div>
            </div>
            {editingDesc ? (
              <div className="space-y-3">
                {aiDescGenerating && (
                  <div className="flex items-center gap-2 text-xs text-[#EF8F00]">
                    <div className="w-3 h-3 border-2 border-[#EF8F00] border-t-transparent rounded-full animate-spin" />
                    AI is writing…
                  </div>
                )}
                <MarkdownEditor
                  value={descDraft}
                  onChange={setDescDraft}
                  projectId={task.projectId}
                  placeholder="Describe what needs to be done…"
                />
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" isLoading={descSaving} onClick={saveDesc}>Save</Button>
                  <Button size="sm" variant="outline" onClick={() => setEditingDesc(false)}>Cancel</Button>
                </div>
              </div>
            ) : task.richTextDesc ? (
              <div
                className="prose prose-sm max-w-none text-slate-600"
                dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(renderMarkdownToHtml(task.richTextDesc)) }}
              />
            ) : (
              <button
                onClick={() => { setDescDraft(""); setEditingDesc(true); }}
                className="w-full py-6 border-2 border-dashed border-[#E8E8E8] rounded-xl text-sm text-[#A0A0A0] hover:border-[#0038BC] hover:text-[#0038BC] transition-colors"
              >
                + Add description
              </button>
            )}
          </div>

          {/* Description image attachments */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <ImageAttachments
              images={task.images ?? []}
              onChange={async (next) => {
                try {
                  await updateTask({ images: next } as any);
                  await reloadTask();
                } catch (e) {
                  alert("Failed to save images. Check console for details.");
                }
              }}
            />
          </div>

          {/* Sub-tasks */}
          <SubTaskList subTasks={subTasks} onUpdate={saveSubTasks} />

          {/* Time tracking */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <p className="text-sm font-medium text-[#111111]">Time tracking</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-20 h-1.5 bg-[#EEEEEE] rounded-full">
                  <div
                    className="h-full bg-[#0038BC] rounded-full"
                    style={{
                      width: `${Math.min(100, task.estimatedHours > 0 ? (totalLogged / task.estimatedHours) * 100 : 0)}%`,
                    }}
                  />
                </div>
                <span className="text-xs text-slate-500">{totalLogged}h / {task.estimatedHours}h</span>
              </div>
            </div>

            <form onSubmit={handleLogHours} className="space-y-3 pb-4 border-b border-[#F4F4F4] mb-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Time range pickers */}
                <TimePicker
                  label="Start time"
                  value={logStart}
                  onChange={setLogStart}
                  placeholder="Select start"
                />
                <TimePicker
                  label="End time"
                  value={logEnd}
                  onChange={setLogEnd}
                  placeholder="Select end"
                />
              </div>

              {autoHours !== null && (
                <div className="flex items-center gap-2 text-xs text-green-700 bg-green-50 border border-green-200 px-3 py-2 rounded-lg">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  Auto-calculated: <strong>{autoHours}h</strong> from selected time range
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={autoHours ? "Hours (auto-calculated)" : "Hours (manual)"}
                  type="number"
                  step="0.1"
                  value={autoHours !== null ? String(autoHours) : hours}
                  onChange={(e) => { if (autoHours === null) setHours(e.target.value); }}
                  placeholder="2.5"
                  disabled={autoHours !== null}
                />
                <Input
                  label="Note"
                  value={logNote}
                  onChange={(e) => setLogNote(e.target.value)}
                  placeholder="What did you work on?"
                />
              </div>
              <Button type="submit" variant="primary" size="sm">Log time</Button>
            </form>

            <div className="space-y-2 max-h-40 overflow-y-auto">
              {task.timeLogs.length > 0 ? (
                task.timeLogs.map((l) => (
                  <div key={l.id} className="flex items-center justify-between p-2.5 bg-[#F7F8FA] border border-[#E8E8E8] rounded-lg">
                    <div>
                      <p className="text-sm text-[#111111]">{l.note}</p>
                      <p className="text-xs text-slate-500">
                        {l.userName ?? l.userId} · {l.createdAt?.split("T")[0]}
                        {l.startTime && l.endTime && (
                          <span className="ml-1 text-[#A0A0A0]">
                            ({l.startTime} – {l.endTime})
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="text-sm font-medium text-[#0038BC]">{l.hours}h</span>
                  </div>
                ))
              ) : (
                <p className="text-sm text-[#A0A0A0] text-center py-2">No time logged yet.</p>
              )}
            </div>
          </div>

          {/* Comments */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
              <p className="text-sm font-medium text-[#111111]">Comments ({comments.length})</p>
            </div>
            <div className="space-y-3 mb-4 max-h-72 overflow-y-auto">
              {comments.map((c) => (
                <CommentItem
                  key={c.id}
                  comment={c}
                  currentUserId={user?.id ?? ""}
                  isAdmin={!!isAdmin}
                  onEdit={handleEditComment}
                  onDelete={handleDeleteComment}
                  onToggleResolved={handleToggleCommentResolved}
                />
              ))}
              {comments.length === 0 && (
                <p className="text-sm text-[#A0A0A0] text-center py-3">No comments yet. Be the first!</p>
              )}
            </div>
            <form onSubmit={handleComment} className="space-y-2">
              <MarkdownEditor
                value={comment}
                onChange={setComment}
                placeholder="Add a comment… use @mentions. Click the image icon to drop a photo in anywhere."
                projectId={task.projectId}
              />
              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="sm" isLoading={commBusy}>
                  <Send className="w-3.5 h-3.5" /> Post
                </Button>
              </div>
            </form>
          </div>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          {/* Details — inline editable */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <p className="text-sm font-medium text-[#111111] mb-3">Details</p>
            <div className="space-y-0">
              {/* Due date — custom picker */}
              <div className="py-2 border-b border-[#F4F4F4]">
                <p className="text-xs text-slate-500 mb-1.5">Due date</p>
                <SingleDatePicker
                  value={task.dueDate}
                  onChange={changeDueDate}
                  placeholder="Set due date"
                />
              </div>

              {/* Estimated hours */}
              <div className="flex items-center justify-between py-2 border-b border-[#F4F4F4]">
                <span className="text-xs text-slate-500">Estimated</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={task.estimatedHours}
                  onChange={(e) => changeEstHours(e.target.value)}
                  className="w-20 text-sm text-[#111111] text-right border-b border-transparent hover:border-[#D0D0D0] focus:border-[#0038BC] bg-transparent focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-xs text-slate-500">Logged</span>
                <span className="text-sm text-[#111111]">{totalLogged}h</span>
              </div>
            </div>
          </div>

          {/* Assignees */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              <p className="text-sm font-medium text-[#111111]">Assignees</p>
            </div>
            <div className="bg-[#F7F8FA] border border-[#E8E8E8] rounded-lg p-2.5 mb-3">
              <p className="flex items-center gap-1 text-xs font-medium text-slate-600 mb-1.5">
                <HelpCircle className="w-3 h-3 text-slate-500" /> How to assign
              </p>
              <p className="text-xs text-slate-500">
                <span className="font-medium text-[#111111]">@username</span> ·{" "}
                <span className="font-medium text-[#111111]">@TeamName</span> ·{" "}
                <span className="font-medium text-[#111111]">email@co.com</span>
              </p>
            </div>
            <AssigneePicker
              users={users}
              teams={teams}
              selected={task.assignees}
              onChange={async (next) => {
                try {
                  await updateTask({ assignees: next as any });
                  reloadTask();
                } catch (e: any) {
                  setMentionResult({ ok: false, msg: e.message });
                }
              }}
              recentIds={recentAssignees}
            />
            {mentionResult && (
              <div className={`flex items-start gap-2 p-2 rounded-lg text-xs mb-3 ${mentionResult.ok ? "bg-green-50 text-green-700 border border-green-200" : "bg-red-50 text-red-700 border border-red-200"}`}>
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                {mentionResult.msg}
              </div>
            )}
            <div className="space-y-1.5 mt-1.5">
              {task.assignees.length > 0 ? (
                task.assignees.map((a, i) => (
                  <div key={i} className="flex items-center justify-between p-2 bg-[#F7F8FA] border border-[#E8E8E8] rounded-lg">
                    <span className="text-sm text-slate-600 truncate">
                      {a.userId ? getName(a.userId) : `@${getTeamName(a.teamId!)}`}
                    </span>
                    <button onClick={() => unassign(a.userId ?? a.teamId!, !!a.teamId)} className="text-xs text-red-600 hover:underline ml-2 shrink-0">
                      Remove
                    </button>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[#A0A0A0]">No assignees yet.</p>
              )}
            </div>
          </div>

          {/* Dependencies */}
          <div className="bg-white border border-[#E8E8E8] rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <GitMerge className="w-3.5 h-3.5 text-slate-500" />
              <p className="text-sm font-medium text-[#111111]">Dependencies</p>
            </div>

            {(task.dependencies ?? []).length > 0 ? (
              <div className="space-y-1.5 mb-3">
                {task.dependencies!.map((dep: any) => {
                  if (dep.taskId) {
                    const depTask = projTasks.find((t) => t.id === dep.taskId);
                    if (!depTask) return null;
                    const done = depTask.status === "Done";
                    return (
                      <div key={dep.id} className={`p-2 rounded-lg border text-sm ${done ? "bg-green-50 border-green-200" : "bg-accent-light border-[#EF8F00]/30"}`}>
                        <div className="flex items-center justify-between">
                          <button onClick={() => navigate(`tasks/${depTask.id}`)} className={`truncate text-left text-xs hover:underline ${done ? "text-green-700 line-through" : "text-[#111111]"}`}>
                            {depTask.title}
                          </button>
                          <button onClick={() => removeDependency(dep.id)} className="text-xs text-red-600 hover:underline ml-2 shrink-0">Remove</button>
                        </div>
                        {dep.note && <p className="text-xs text-slate-500 mt-1 italic">{dep.note}</p>}
                      </div>
                    );
                  }
                  // person/team-type dependency
                  const label = dep.userId ? getName(dep.userId) : `@${getTeamName(dep.teamId)}`;
                  const isAssigned = dep.userId
                    ? task.assignees.some((a) => a.userId === dep.userId)
                    : task.assignees.some((a) => a.teamId === dep.teamId);
                  return (
                    <div key={dep.id} className={`p-2 rounded-lg border text-sm ${isAssigned ? "bg-green-50 border-green-200" : "bg-accent-light border-[#EF8F00]/30"}`}>
                      <div className="flex items-center justify-between">
                        <span className={`truncate text-xs ${isAssigned ? "text-green-700 line-through" : "text-[#111111]"}`}>
                          {label} {isAssigned ? "(assigned)" : "(not yet assigned)"}
                        </span>
                        <button onClick={() => removeDependency(dep.id)} className="text-xs text-red-600 hover:underline ml-2 shrink-0">Remove</button>
                      </div>
                      {dep.note && <p className="text-xs text-slate-500 mt-1 italic">{dep.note}</p>}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#A0A0A0] mb-3">No dependencies.</p>
            )}

            {/* Add new dependency */}
            <p className="text-xs text-slate-500 mb-1.5">Add a person/team blocker:</p>
            <AssigneePicker
              users={users}
              teams={teams}
              selected={[]}
              onChange={(next) => next.forEach((d) => addPersonDependency(d, depNoteDraft))}
              recentIds={recentAssignees}
            />
            <input
              value={depNoteDraft}
              onChange={(e) => setDepNoteDraft(e.target.value)}
              placeholder="Optional note for the next dependency you add…"
              className="w-full mt-2 px-2.5 py-1.5 border border-[#D0D0D0] rounded-lg text-xs focus:outline-none focus:border-[#0038BC]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}