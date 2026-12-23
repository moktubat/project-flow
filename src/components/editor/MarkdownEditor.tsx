import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Bold, Italic, Code, Link, Heading1, List, Sparkles, AlertCircle, Image as ImageIcon, X } from "lucide-react";
import DOMPurify from "dompurify";
import { apiFetch } from "@/src/lib/api";
import { renderMarkdownToHtml } from "@/src/lib/render-markdown.js";
import { uploadFileToCloudinary } from "@/src/lib/cloudinary-upload.js";

interface MarkdownEditorProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  projectId?: string;
  extraToolbar?: React.ReactNode;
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

export function MarkdownEditor({ value, onChange, placeholder = "Write something...", projectId, extraToolbar }: MarkdownEditorProps) {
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
        if (res.ok) setSuggestions(await res.json());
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

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "@" && projectId) { setShowMention(true); setMentionQuery(""); mentionIndexRef.current = index; }
    if (showMention && (e.key === "Escape" || e.key === " ")) setShowMention(false);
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
      alert(e.message || "Image upload failed.");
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
    { icon: Link, action: () => { const u = prompt("URL:"); if (u) insert("[", `](${u})`); }, title: "Link" },
  ];

  const isEmpty = segments.length === 1 && segments[0].type === "text" && !(segments[0] as any).text;

  return (
    <div className="border border-[#D0D0D0] rounded-lg bg-white focus-within:border-[#0038BC] focus-within:ring-2 focus-within:ring-[#0038BC]/10 transition-colors">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#E8E8E8] bg-[#F7F8FA]">
        <div className="flex items-center gap-0.5">
          {toolbarBtns.map(({ icon: Icon, action, title }) => (
            <button key={title} type="button" onClick={action} title={title}
              className="p-1.5 text-slate-500 hover:text-[#111111] hover:bg-[#EEEEEE] rounded transition-colors">
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
          <button
            type="button"
            title="Insert image"
            disabled={uploadingImage}
            onClick={() => imageInputRef.current?.click()}
            className="p-1.5 text-slate-500 hover:text-[#111111] hover:bg-[#EEEEEE] rounded transition-colors disabled:opacity-50"
          >
            {uploadingImage
              ? <div className="w-3.5 h-3.5 border-2 border-[#0038BC] border-t-transparent rounded-full animate-spin" />
              : <ImageIcon className="w-3.5 h-3.5" />}
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            className="hidden"
            onChange={(e) => { handleImageFiles(e.target.files); e.target.value = ""; }}
          />
          {extraToolbar && (
            <>
              <span className="w-px h-4 bg-[#E8E8E8] mx-1" />
              {extraToolbar}
            </>
          )}
        </div>
        <div className="flex bg-[#EEEEEE] p-0.5 rounded-md text-xs">
          {["Write", "Preview"].map((t) => (
            <button key={t} type="button"
              onClick={() => setIsPreview(t === "Preview")}
              className={`px-2.5 py-1 rounded transition-colors ${(t === "Preview") === isPreview ? "bg-white text-[#111111] shadow-sm" : "text-slate-500"}`}>
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="relative">
        {!isPreview ? (
          <div className="rounded-b-lg">
            {segments.map((seg, i) => {
              if (seg.type === "image") {
                return (
                  <div key={`img-${i}-${seg.url}`} className="px-3 py-2">
                    <div className="relative inline-block group rounded-lg overflow-hidden border border-[#E8E8E8] bg-[#F7F8FA]">
                      <img src={seg.url} alt={seg.alt} loading="lazy" className="max-w-full max-h-56 object-contain block" />
                      <button
                        type="button"
                        onClick={() => removeImage(i)}
                        className="absolute top-1.5 right-1.5 p-1 bg-black/60 hover:bg-black/80 text-white rounded-md opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Remove image"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              }
              const isOnlySegment = segments.length === 1;
              return (
                <textarea
                  key={`text-${i}`}
                  ref={(el) => { if (el) { textareaRefs.current.set(i, el); autosize(el); } else { textareaRefs.current.delete(i); } }}
                  value={seg.text}
                  onChange={(e) => handleTextChange(i, e)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  onFocus={() => { activeIndexRef.current = i; }}
                  placeholder={i === 0 && isEmpty ? placeholder : ""}
                  rows={1}
                  className={`w-full px-3 text-sm text-[#111111] placeholder:text-[#A0A0A0] resize-none overflow-hidden block
                              border-0 focus:border-0 outline-none focus:outline-none
                              ring-0 focus:ring-0 shadow-none focus:shadow-none
                              appearance-none bg-transparent ${isOnlySegment ? "py-2.5" : "py-1"
                    }`}
                  style={{ minHeight: isOnlySegment ? "80px" : "20px" }}
                />
              );
            })}
          </div>
        ) : (
          <div
            className="min-h-25 px-3 py-2.5 text-sm text-slate-600 prose prose-sm max-w-none"
            dangerouslySetInnerHTML={{
              __html: value.trim()
                ? DOMPurify.sanitize(renderMarkdownToHtml(value))
                : "<span class='text-[#A0A0A0] italic'>Nothing to preview.</span>",
            }}
          />
        )}

        {/* Mention dropdown */}
        {showMention && projectId && (
          <div className="absolute bottom-full mb-1 left-2 bg-white border border-[#E8E8E8] rounded-lg shadow-lg z-[100] w-56 p-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-2 pb-1.5 border-b border-[#E8E8E8]">
              <Sparkles className="w-3 h-3 text-[#0038BC]" />
              Mentions
            </div>
            {suggestions.users.length === 0 && suggestions.teams.length === 0 ? (
              <div className="flex items-center gap-1.5 text-xs text-[#A0A0A0] py-1">
                <AlertCircle className="w-3.5 h-3.5" /> No matches
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto space-y-0.5">
                {suggestions.users.length > 0 && (
                  <>
                    <p className="text-xs text-[#A0A0A0] px-1 mb-1">Users</p>
                    {suggestions.users.map((u) => (
                      <button key={u.id} type="button" onClick={() => selectMention(`@${u.username}`)}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-[#F4F4F4] text-sm flex items-center justify-between">
                        <span className="font-medium text-[#111111]">{u.name}</span>
                        <span className="text-xs text-[#A0A0A0]">@{u.username}</span>
                      </button>
                    ))}
                  </>
                )}
                {suggestions.teams.length > 0 && (
                  <>
                    <p className="text-xs text-[#A0A0A0] px-1 mt-1 mb-1">Teams</p>
                    {suggestions.teams.map((t) => (
                      <button key={t.id} type="button" onClick={() => selectMention(`@${t.name}`)}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-[#F4F4F4] text-sm flex items-center justify-between">
                        <span className="font-medium text-[#111111]">{t.name}</span>
                        <span className="text-xs text-[#0038BC]">Team</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}