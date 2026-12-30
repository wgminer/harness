/** The last paragraph of a reply as plain text. Agents put the result at the end. */
export function previewText(markdown: string): string {
  const paragraphs = markdown
    .replace(/```[\s\S]*?(```|$)/g, "")
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/^\s*(#{1,6}|[-*+]|\d+\.|>)\s+/gm, "")
        .replace(/\*\*|`/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  return paragraphs[paragraphs.length - 1] ?? "";
}
