const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const memorySection = (file: string, content: string) => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!frontmatter) return undefined;
  const field = (name: string) => {
    const value = new RegExp(`^${name}: (.*)$`, "m").exec(frontmatter[1]!)?.[1]?.trim();
    if (!value) return "";
    if (!value.startsWith('"')) return value;
    try {
      const decoded: unknown = JSON.parse(value);
      return typeof decoded === "string" ? decoded : "";
    } catch {
      return "";
    }
  };
  const date = field("date");
  const kind = field("kind");
  if (!date || !kind) return undefined;
  const title = field("title");
  return {
    header: `\n<memory-entry file="${escape(file)}">\nDate: ${escape(date)}\nKind: ${escape(kind)}\n${title ? `Title: ${escape(title)}\n` : ""}Body:\n`,
    body: escape(content.slice(frontmatter[0].length).trim()),
    footer: "\n</memory-entry>\n",
  };
};
