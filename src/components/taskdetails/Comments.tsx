import React, { useState } from "react";
import DOMPurify from "dompurify";
import { CheckCircle2, Circle, MessageSquare, Pencil, Trash2 } from "lucide-react";
import { Comment } from "../../types/index.js";
import { useComments } from "../../hooks/useComments.js";
import { apiSend } from "../../lib/api.js";
import { cx } from "../../lib/cx.js";
import { formatDateTime } from "../../lib/date.js";
import { roleLabel } from "../../lib/format.js";
import { isAdmin } from "../../lib/permissions.js";
import { askToConfirm, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { MarkdownEditor } from "../editor/MarkdownEditor.js";
import { ImageAttachments } from "../ImageAttachments.js";
import { Alert } from "../ui/Alert.js";
import { Avatar } from "../ui/Avatar.js";
import { Badge } from "../ui/Badge.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Prose } from "../ui/Prose.js";
import { SkeletonRows } from "../ui/Spinner.js";

export function Comments({ taskId, projectId }: { taskId: string; projectId: string }) {
  const { comments, isLoading, error, refresh, addComment } = useComments(taskId);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const post = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    try { await addComment({ content: draft, images: [] }); setDraft(""); } catch (err) { notifyError(err); } finally { setBusy(false); }
  };

  return (
    <Card icon={MessageSquare} title="Comments" note={comments.length || undefined}>
      {isLoading ? <SkeletonRows rows={2} /> : error ? <Alert message={error} /> : comments.length === 0 ? <EmptyState icon={MessageSquare} title="No comments yet" compact /> : (
        <ul className="space-y-3">{comments.map((c) => <CommentItem key={c.id} comment={c} projectId={projectId} onChanged={refresh} />)}</ul>
      )}
      <form onSubmit={post} className="mt-4 space-y-3">
        <MarkdownEditor label="New comment" value={draft} onChange={setDraft} projectId={projectId} placeholder="Write a comment. Type @ to mention someone." />
        <div className="flex justify-end"><Button type="submit" variant="secondary" isLoading={busy} disabled={!draft.trim()}>Post comment</Button></div>
      </form>
    </Card>
  );
}

function CommentItem({ comment, projectId, onChanged }: { comment: Comment; projectId: string; onChanged: () => Promise<unknown> }) {
  const user = useUIStore((s) => s.user);
  const isOwn = comment.userId === user?.id;
  const [draft, setDraft] = useState<string | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const run = async (method: "PUT" | "DELETE", body?: unknown) => {
    setBusy(true);
    try { await apiSend(`/api/comments/${comment.id}`, method, body); await onChanged(); setDraft(null); } catch (e) { notifyError(e); } finally { setBusy(false); }
  };
  const remove = async () => { if (await askToConfirm({ title: "Delete this comment?", body: "This can't be undone.", action: "Delete" })) await run("DELETE"); };

  return (
    <li className={cx("rounded-tile p-4", comment.resolved ? "bg-success-100" : "bg-surface-muted")}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Avatar name={comment.userName} size="md" className="bg-edge" />
        <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2"><span aria-hidden="true" className="font-medium">{comment.userName}</span>{comment.resolved && <Badge tone="success" className="bg-success-200">Resolved</Badge>}</p><p className={cx("text-xs font-medium", comment.resolved ? "text-ink" : "text-muted")}>{roleLabel(comment.userRole)} · {formatDateTime(comment.createdAt)}{comment.editedAt && " · edited"}</p></div>
        <div className="flex">
          <IconButton icon={comment.resolved ? CheckCircle2 : Circle} label={comment.resolved ? "Mark as not resolved" : "Mark as resolved"} aria-pressed={!!comment.resolved} disabled={busy} onClick={() => run("PUT", { resolved: !comment.resolved })} className={comment.resolved ? "text-success-800" : undefined} />
          {isOwn && <IconButton icon={Pencil} label="Edit comment" disabled={busy} onClick={() => { setDraft(comment.content); setImages(comment.images ?? []); }} />}
          {(isOwn || isAdmin(user)) && <IconButton icon={Trash2} label="Delete comment" danger disabled={busy} onClick={remove} />}
        </div>
      </div>
      {draft === null ? (
        <><Prose text={comment.content} mentions />{!!comment.images?.length && <div className="mt-2"><ImageAttachments compact readOnly images={comment.images} /></div>}</>
      ) : (
        <div className="space-y-3">
          <MarkdownEditor label="Edit comment" value={draft} onChange={setDraft} projectId={projectId} />
          <ImageAttachments compact images={images} onChange={setImages} />
          <div className="flex gap-2"><Button size="sm" isLoading={busy} disabled={!draft.trim() && !images.length} onClick={() => run("PUT", { content: DOMPurify.sanitize(draft), images })}>Save</Button><Button size="sm" variant="outline" onClick={() => setDraft(null)}>Cancel</Button></div>
        </div>
      )}
    </li>
  );
}
