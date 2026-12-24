import { marked } from "marked";

// Google shows about 155 characters of a description on a desktop screen.
const MAX_LENGTH = 155;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

/** The start of a Markdown text as plain text, cut off between words. */
export function excerpt(markdown: string, maxLength = MAX_LENGTH) {
  // Without async extensions `marked.parse` returns a string.
  const html = marked.parse(markdown) as string;
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? "")
    .replace(/\s+/g, " ")
    .replace(/ ([.,;:!?])/g, "$1")
    .trim();

  if (text.length <= maxLength) return text;

  const cut = text.slice(0, maxLength);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[.,;:]$/, "")}…`;
}
