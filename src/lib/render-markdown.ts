const escapeAttribute = (s: string) => s.replace(/"/g, "&quot;");

/** Turns the small set of Markdown we support into HTML. Always clean the result with DOMPurify before showing it. */
export function renderMarkdownToHtml(text: string): string {
    const IMAGE_RE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
    const LINK_RE = /\[(.*?)\]\((https?:\/\/[^\s)]+)\)/g;
    const BARE_URL_RE = /(https?:\/\/[^\s<]+[^\s<.,)])/g;

    const renderLine = (line: string): string => {
        // Finished pieces are set aside, so later rules don't change what is inside them.
        const done: string[] = [];
        const stash = (html: string) => `\u0000${done.push(html) - 1}\u0000`;
        const link = (url: string, label: string) => stash(`<a href="${escapeAttribute(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
        let html = line
            .replace(IMAGE_RE, (_m, alt, url) => stash(`<img src="${escapeAttribute(url)}" alt="${escapeAttribute(alt)}" loading="lazy" />`))
            .replace(LINK_RE, (_m, label, url) => link(url, label))
            .replace(/`(.+?)`/g, (_m, code) => stash(`<code>${code}</code>`))
            .replace(BARE_URL_RE, (url) => link(url, url))
            .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
            .replace(/\*(.+?)\*/g, "<em>$1</em>");
        // A link's label can hold another finished piece, so repeat until none is left.
        for (let i = 0; i < 3; i++) html = html.replace(/\u0000(\d+)\u0000/g, (_m, n) => done[Number(n)]);
        return html;
    };

    return text
        .split("\n")
        .map((line) => {
            if (line.startsWith("# ")) return `<h3>${renderLine(line.slice(2))}</h3>`;
            if (line.startsWith("- ")) return `<li>${renderLine(line.slice(2))}</li>`;
            return line.trim() ? `<p>${renderLine(line)}</p>` : "";
        })
        .join("")
        .replace(/(?:<li>.*?<\/li>)+/g, (items) => `<ul>${items}</ul>`);
}
