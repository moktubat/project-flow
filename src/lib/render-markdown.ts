export function renderMarkdownToHtml(text: string): string {
    const linkify = (s: string) =>
        s.replace(
            /(https?:\/\/[^\s<]+[^\s<.,)])/g,
            "<a href='$1' target='_blank' rel='noopener noreferrer' class='text-[#0038BC] underline break-all'>$1</a>"
        );

    const renderLine = (line: string): string => {
        // Convert [text](url) links first, THEN linkify any remaining bare URLs
        let html = line
            .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
            .replace(/\*(.*?)\*/g, "<em>$1</em>")
            .replace(/`(.*?)`/g, "<code class='bg-[#F4F4F4] px-1 rounded text-xs font-mono'>$1</code>")
            .replace(
                /\[(.*?)\]\((https?:\/\/[^\s)]+)\)/g,
                "<a href='$2' target='_blank' rel='noopener noreferrer' class='text-[#0038BC] underline'>$1</a>"
            );
        html = linkify(html);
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