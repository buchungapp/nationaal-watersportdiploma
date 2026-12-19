// Reads the MDX pages under content/docs the way the docs site sees them:
// their address, their heading anchors, their links and their code blocks.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Slugger from "github-slugger";

export const appDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const contentDir = path.join(appDir, "content", "docs");

export interface Heading {
  readonly depth: number;
  readonly text: string;
  readonly id: string;
  /** True when the id was written as `[#id]` after the heading text. */
  readonly custom: boolean;
}

export interface CodeBlock {
  readonly lang: string;
  readonly meta: string;
  readonly code: string;
  /** The value of a `{/* schema: X *\/}` comment on the line before the block. */
  readonly schema: string | undefined;
  readonly line: number;
}

export interface Page {
  readonly file: string;
  readonly url: string;
  readonly source: string;
  /** The page without its frontmatter and code blocks. */
  readonly prose: string;
  readonly headings: ReadonlyArray<Heading>;
  readonly codeBlocks: ReadonlyArray<CodeBlock>;
}

function listMdx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listMdx(full);
    return entry.name.endsWith(".mdx") ? [full] : [];
  });
}

/** The address of a page, as fumadocs derives it from the file path. */
export function urlOf(file: string): string {
  const relative = path
    .relative(contentDir, file)
    .replace(/\.mdx$/, "")
    .split(path.sep);
  if (relative.at(-1) === "index") relative.pop();
  return ["/docs", ...relative].join("/");
}

// A fence may be indented, as inside a list item.
const fence = /^(\s*)(```+|~~~+)(\S*)\s*(.*)$/;
const schemaComment = /^\{\/\*\s*schema:\s*([\w-]+)\s*\*\/\}$/;
// Fumadocs reads a custom id from `[#id]` at the end of the heading text.
const customId = /\s*\[#([^\]]+?)]\s*$/;

/**
 * The text of a heading as the slugger sees it: Markdown syntax removed. The
 * pages keep headings to plain text, inline code and links.
 */
function flatten(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim();
}

export function parsePage(file: string): Page {
  return parseSource(readFileSync(file, "utf8"), file);
}

/** Parses the text of a page; `file` gives its address. */
export function parseSource(source: string, file: string): Page {
  const lines = source.split("\n");
  const headings: Heading[] = [];
  const codeBlocks: CodeBlock[] = [];
  const proseLines: string[] = [];
  const slugger = new Slugger();
  let index = 0;
  if (lines[0] === "---") {
    index = lines.indexOf("---", 1) + 1;
  }
  for (; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const open = fence.exec(line);
    if (open) {
      const [, indent = "", marker = "```", lang = "", meta = ""] = open;
      const body: string[] = [];
      const start = index;
      index++;
      while (
        index < lines.length &&
        !lines[index]?.trimStart().startsWith(marker)
      ) {
        const bodyLine = lines[index] ?? "";
        body.push(
          bodyLine.startsWith(indent)
            ? bodyLine.slice(indent.length)
            : bodyLine,
        );
        index++;
      }
      const previous = lines[start - 1]?.trim() ?? "";
      codeBlocks.push({
        lang,
        meta,
        code: body.join("\n"),
        schema: schemaComment.exec(previous)?.[1],
        line: start + 1,
      });
      continue;
    }
    proseLines.push(line);
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const [, hashes = "", raw = ""] = heading;
      const custom = customId.exec(raw);
      const text = flatten(custom ? raw.slice(0, custom.index) : raw);
      headings.push({
        depth: hashes.length,
        text,
        id: custom?.[1] ?? slugger.slug(text),
        custom: custom !== null,
      });
    }
  }
  return {
    file,
    url: urlOf(file),
    source,
    prose: proseLines.join("\n"),
    headings,
    codeBlocks,
  };
}

export function loadPages(dir = contentDir): Page[] {
  return listMdx(dir).map(parsePage);
}

/**
 * Every link target in a page: Markdown links, reference-style link
 * definitions (`[name]: /docs/...`) and `href` attributes.
 */
export function linksOf(page: Page): string[] {
  const links: string[] = [];
  for (const match of page.prose.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (match[1]) links.push(match[1]);
  }
  for (const match of page.prose.matchAll(
    /^\s*\[[^\]]+\]:\s*<?([^\s>]+)>?/gm,
  )) {
    if (match[1]) links.push(match[1]);
  }
  for (const match of page.prose.matchAll(/\bhref=["']([^"']+)["']/g)) {
    if (match[1]) links.push(match[1]);
  }
  return links;
}
