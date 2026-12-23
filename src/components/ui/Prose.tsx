import DOMPurify from "dompurify";
import { useMemo } from "react";
import { renderMarkdownToHtml } from "../../lib/render-markdown.js";

/** Shows text that people wrote. It is cleaned here, so nothing in it can run. */
export function Prose({ text, mentions }: { text: string; mentions?: boolean }) {
  const html = useMemo(() => {
    const clean = DOMPurify.sanitize(renderMarkdownToHtml(text), { ADD_ATTR: ["target"] });
    if (!mentions) return clean;
    // Only text outside tags, so an "@" inside a link address stays as it is.
    return clean.replace(/(^|>)([^<]*)/g, (_m, tag, words) => tag + words.replace(/(^|\s)@([\w.-]+)/g, '$1<strong class="font-medium text-primary-700">@$2</strong>'));
  }, [text, mentions]);
  return <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />;
}
