import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Bold, Italic, Code, Link, Heading1, List, Image as ImageIcon, X } from "lucide-react";
import { apiFetch } from "@/src/lib/api.js";
import { cx } from "@/src/lib/cx.js";
import { notifyError } from "@/src/store/feedback-store.js";
import { IconButton } from "../ui/Button.js";
import { useFieldInfo } from "../ui/Field.js";
import { Prose } from "../ui/Prose.js";
import { uploadFileToCloudinary } from "@/src/lib/cloudinary-upload.js";

interface MarkdownEditorProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  projectId?: string;
  /** Read out as the name of the text box when there is no Field around it. */
  label?: string;
}

const IMAGE_MD_RE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;

type Segment =
  | { type: "text"; text: string }
  | { type: "image"; alt: string; url: string };

function parseSegments(value: string): Segment[] {
  const segments: Segment[] = [];
  const re = new RegExp(IMAGE_MD_RE);
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value)) !== null) {
    segments.push({ type: "text", text: value.slice(lastIndex, m.index) });
    segments.push({ type: "image", alt: m[1], url: m[2] });
    lastIndex = m.index + m[0].length;
  }
  segments.push({ type: "text", text: value.slice(lastIndex) });
  return segments;
}

function serializeSegments(segments: Segment[]): string {
  return segments.map((s) => (s.type === "text" ? s.text : `![${s.alt}](${s.url})`)).join("");
}

function autosize(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.max(el.scrollHeight, 32)}px`;
}

export function MarkdownEditor({ value, onChange, placeholder = "Write something...", projectId, label }: MarkdownEditorProps) {
  const field = useFieldInfo();
  const [mentionPick, setMentionPick] = useState(0);
  const [isPreview, setIsPreview] = useState(false);
  const [showMention, setShowMention] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [suggestions, setSuggestions] = useState<{ users: any[]; teams: any[] }>({ users: [], teams: [] });
  const [uploadingImage, setUploadingImage] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Ordered blocks: text and image segments, in the order they actually appear.
  const segments = useMemo(() => parseSegments(value), [value]);

  // Track which text segment is currently focused, so toolbar actions /
  // image inserts / mentions land in the right place.
  const activeIndexRef = useRef(0);
  const textareaRefs = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const mentionIndexRef = useRef(0);

  useEffect(() => {
    // Keep every text textarea sized to its content whenever segments change.
    textareaRefs.current.forEach((el) => autosize(el));
  }, [segments]);

  useEffect(() => {
    if (!projectId || !mentionQuery) { setSuggestions({ users: [], teams: [] }); return; }
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/projects/${projectId}/mentionable?q=${encodeURIComponent(mentionQuery)}`);
        if (res.ok) { setSuggestions(await res.json()); setMentionPick(0); }
      } catch { }
    }, 150);
    return () => clearTimeout(t);
  }, [mentionQuery, projectId]);

  const commit = useCallback((nextSegments: Segment[]) => {
    onChange(serializeSegments(nextSegments));
  }, [onChange]);

  const updateTextSegment = (index: number, newText: string) => {
    const next = segments.slice();
    next[index] = { type: "text", text: newText };
    commit(next);
  };

  const getActiveTextarea = (): { index: number; el: HTMLTextAreaElement } | null => {
    let idx = activeIndexRef.current;
    if (segments[idx]?.type !== "text") {
      idx = segments.length - 1; // fall back to last (always text)
    }
    const el = textareaRefs.current.get(idx);
    if (!el) return null;
    return { index: idx, el };
  };

  // Insert markup (bold/italic/etc.) into the active text segment at its cursor.
  const insert = (before: string, after = "") => {
    const active = getActiveTextarea();
    if (!active) return;
    const { index, el } = active;
    const text = (segments[index] as any).text as string;
    const s = el.selectionStart, e = el.selectionEnd;
    const sel = text.substring(s, e);
    const nextText = text.substring(0, s) + before + sel + after + text.substring(e);
    updateTextSegment(index, nextText);
    setTimeout(() => { el.focus(); el.setSelectionRange(s + before.length, s + before.length + sel.length); }, 0);
  };

  const handleTextChange = (index: number, e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    updateTextSegment(index, val);
    autosize(e.target);
    if (showMention && mentionIndexRef.current === index) {
      const before = val.substring(0, e.target.selectionStart);
      const at = before.lastIndexOf("@");
      if (at !== -1) setMentionQuery(before.substring(at + 1));
      else setShowMention(false);
    }
  };

  // The server's answer can be for fewer letters than are typed by now, so it is checked again. Names that start with them come first.
  const typed = mentionQuery.toLowerCase();
  const rank = (o: { name: string; text: string }) => (o.text.toLowerCase().startsWith(`@${typed}`) || o.name.toLowerCase().split(" ").some((w) => w.startsWith(typed)) ? 0 : 1);
  const options = [
    ...suggestions.users.map((u) => ({ id: u.id, name: u.name, note: `@${u.username}`, text: `@${u.username}` })),
    ...suggestions.teams.map((t) => ({ id: t.id, name: t.name, note: "Team", text: `@${t.name}` })),
  ].filter((o) => `${o.name} ${o.text}`.toLowerCase().includes(typed)).sort((a, b) => rank(a) - rank(b));

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "@" && projectId) { setShowMention(true); setMentionQuery(""); mentionIndexRef.current = index; }
    if (!showMention) return;
    if (e.key === "Escape" || e.key === " ") { if (e.key === "Escape") e.preventDefault(); setShowMention(false); }
    else if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setMentionPick((mentionPick + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); }
    else if (options[mentionPick] && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); selectMention(options[mentionPick].text); }
  };

  const selectMention = (text: string) => {
    const index = mentionIndexRef.current;
    const el = textareaRefs.current.get(index);
    if (!el) return;
    const segText = (segments[index] as any).text as string;
    const before = segText.substring(0, el.selectionStart);
    const at = before.lastIndexOf("@");
    if (at === -1) return;
    const nextText = segText.substring(0, at) + text + " " + segText.substring(el.selectionStart);
    updateTextSegment(index, nextText);
    setShowMention(false);
    setTimeout(() => { el.focus(); const c = at + text.length + 1; el.setSelectionRange(c, c); }, 0);
  };

  // Insert an image at the active cursor position, splitting that text block.
  const insertImageAtCursor = (url: string, alt: string) => {
    const active = getActiveTextarea();
    const next = segments.slice();

    if (!active) {
      // No focused textarea — append to the very end.
      const lastIdx = next.length - 1;
      const lastText = (next[lastIdx] as any).text as string;
      next[lastIdx] = { type: "text", text: lastText.replace(/\s+$/, "") + "\n\n" };
      next.push({ type: "image", alt, url });
      next.push({ type: "text", text: "\n\n" });
      commit(next);
      return;
    }

    const { index, el } = active;
    const text = (segments[index] as any).text as string;
    const pos = el.selectionStart;
    const before = text.substring(0, pos).replace(/\s+$/, "");
    const after = text.substring(pos).replace(/^\s+/, "");

    next.splice(
      index,
      1,
      { type: "text", text: before ? before + "\n\n" : "" },
      { type: "image", alt, url },
      { type: "text", text: after ? "\n\n" + after : "" }
    );
    commit(next);
  };

  const removeImage = (index: number) => {
    // Merge the surrounding text segments back into one, dropping the image.
    const before = segments[index - 1];
    const after = segments[index + 1];
    if (before?.type === "text" && after?.type === "text") {
      const merged: Segment = { type: "text", text: (before.text + after.text).trim() ? before.text + after.text : "" };
      const next = segments.slice(0, index - 1).concat([merged]).concat(segments.slice(index + 2));
      commit(next);
    } else {
      commit(segments.filter((_, i) => i !== index));
    }
  };

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingImage(true);
    try {
      for (const file of Array.from(files)) {
        const data = await uploadFileToCloudinary(file);
        if (data.url) {
          insertImageAtCursor(data.url, file.name.replace(/[\[\]]/g, ""));
        }
      }
    } catch (e: any) {
      notifyError(e, "The image could not be uploaded.");
    } finally {
      setUploadingImage(false);
    }
  };

  const toolbarBtns = [
    { icon: Bold, action: () => insert("**", "**"), title: "Bold" },
    { icon: Italic, action: () => insert("*", "*"), title: "Italic" },
    { icon: Heading1, action: () => insert("# "), title: "Heading" },
    { icon: List, action: () => insert("- "), title: "List" },
    { icon: Code, action: () => insert("`", "`"), title: "Code" },
    { icon: Link, action: () => insert("[", "](https://)"), title: "Link" },
  ];

  const isEmpty = segments.length === 1 && segments[0].type === "text" && !(segments[0] as any).text;

  return (
    <div className="relative rounded-control border border-edge bg-surface transition-colors focus-within:border-ink">
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-line p-1">
        <div className="flex items-center">
          {toolbarBtns.map(({ icon, action, title }) => <IconButton key={title} icon={icon} label={title} onClick={action} disabled={isPreview} className="size-8" />)}
          <IconButton icon={ImageIcon} label="Insert image" isLoading={uploadingImage} disabled={isPreview} onClick={() => imageInputRef.current?.click()} className="size-8" />
          <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { handleImageFiles(e.target.files); e.target.value = ""; }} />
        </div>
        <button type="button" aria-pressed={isPreview} onClick={() => setIsPreview(!isPreview)} className={cx("h-8 rounded-control px-3 text-xs font-medium transition-colors", isPreview ? "bg-primary-100 text-primary-800" : "text-muted hover:bg-surface-muted hover:text-ink")}>Preview</button>
      </div>

      {isPreview ? (
        <div className="min-h-20 px-3 py-2.5">{value.trim() ? <Prose text={value} mentions /> : <p className="text-muted">Nothing to preview.</p>}</div>
      ) : (
        segments.map((seg, i) => seg.type === "image" ? (
          <div key={`img-${i}-${seg.url}`} className="px-3 py-2">
            <div className="relative inline-block overflow-hidden rounded-tile bg-surface-muted">
              <img src={seg.url} alt={seg.alt} loading="lazy" className="block max-h-56 max-w-full object-contain" />
              <button type="button" aria-label="Remove image" title="Remove image" onClick={() => removeImage(i)} className="absolute top-2 right-2 inline-flex size-8 items-center justify-center rounded-control bg-surface text-ink hover:bg-surface-muted"><X className="size-4" aria-hidden="true" /></button>
            </div>
          </div>
        ) : (
          <textarea
            key={`text-${i}`}
            {...(i === 0 && field ? field : { "aria-label": label ?? placeholder })}
            ref={(el) => { if (el) { textareaRefs.current.set(i, el); autosize(el); } else { textareaRefs.current.delete(i); } }}
            value={seg.text}
            onChange={(e) => handleTextChange(i, e)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onFocus={() => { activeIndexRef.current = i; }}
            placeholder={i === 0 && isEmpty ? placeholder : ""}
            rows={1}
            className={cx("block w-full resize-none overflow-hidden bg-transparent px-3 text-sm outline-none", segments.length === 1 ? "min-h-20 py-2.5" : "min-h-5 py-1")}
          />
        ))
      )}

      {showMention && projectId && mentionQuery && !isPreview && (
        <div className="absolute bottom-full left-2 z-10 mb-1 max-h-56 w-64 overflow-y-auto rounded-tile bg-surface p-2 shadow-float">
          <p role="status" className="px-2 pb-1 text-xs font-medium text-muted">{options.length ? "Mention someone" : "No matches"}</p>
          {options.map((o, i) => (
            <button key={o.id} type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => selectMention(o.text)} className={cx("flex w-full items-center justify-between gap-2 rounded-control px-2 py-2 text-left text-sm hover:bg-surface-muted", i === mentionPick && "bg-surface-muted")}>
              <span className="truncate font-medium">{o.name}</span><span className="shrink-0 text-xs text-muted">{o.note}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
