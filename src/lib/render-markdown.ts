export function renderMarkdownToHtml(text: string): string {
    const IMAGE_RE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
    const LINK_RE = /\[(.*?)\]\((https?:\/\/[^\s)]+)\)/g;
    const BARE_URL_RE = /(https?:\/\/[^\s<]+[^\s<.,)])/g;

    const renderLine = (line: string): string => {
        const placeholders: string[] = [];
        const stash = (html: string) => {
            placeholders.push(html);
            return `\u0000${placeholders.length - 1}\u0000`;
        };

        let html = line
            .replace(IMAGE_RE, (_m, alt, url) =>
                stash(`<img src='${url}' alt='${alt}' loading='lazy' class='max-w-full max-h-72 rounded-lg border border-[#E8E8E8] my-1.5 block' />`)
            )
            .replace(LINK_RE, (_m, txt, url) =>
                stash(`<a href='${url}' target='_blank' rel='noopener noreferrer' class='text-[#0038BC] underline'>${txt}</a>`)
            );

        html = html
            .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
            .replace(/\*(.*?)\*/g, "<em>$1</em>")
            .replace(/`(.*?)`/g, "<code class='bg-[#F4F4F4] px-1 rounded text-xs font-mono'>$1</code>")
            .replace(BARE_URL_RE, (m) =>
                stash(`<a href='${m}' target='_blank' rel='noopener noreferrer' class='text-[#0038BC] underline break-all'>${m}</a>`)
            );

        html = html.replace(/\u0000(\d+)\u0000/g, (_m, i) => placeholders[Number(i)]);
        return html;
    };

    return text
        .split("\n")
        .map((line) => {
            if (line.startsWith("# ")) return `<h3 class="font-semibold text-[#111111]">${renderLine(line.slice(2))}</h3>`;
            if (line.startsWith("- ")) return `<li class="ml-4 list-disc">${renderLine(line.slice(2))}</li>`;
            if (!line.trim()) return "<br/>";
            return `<p>${renderLine(line)}</p>`;
        })
        .join("");
}