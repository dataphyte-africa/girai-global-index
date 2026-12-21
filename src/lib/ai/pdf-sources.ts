import { REPORT_2026_LANGUAGE_FILES } from "@/lib/data-download/config";
import { resolveSitePath } from "./site-routes";
import type { GiraiSource } from "./types";

/**
 * Keeps PDF files — above all the regional briefs in the file_search vector
 * store — out of what the assistant shows, while leaving every other source
 * intact. Client-safe: the API route, the chat renderer, the Sources lists and
 * the issue-report preview all share these rules.
 *
 * Rules for a link:
 * - A published report or methodology PDF (e.g. /downloads/GIRAI-2026-methodology.pdf)
 *   is rewritten to its download page (/download/methodology/2026), so the
 *   main report stays one click away without a raw file link.
 * - Any other PDF on this site or a GIRAI-owned host, or any regional brief,
 *   loses its link (the link text stays).
 * - Third-party PDFs are kept: evidence items and web results are often an
 *   official government PDF, and those are the source being cited.
 * - Site paths must resolve to a real page (see resolveSitePath); others lose
 *   their link rather than 404.
 */

const MAIN_DOWNLOAD_PDFS: Record<string, { href: string; label: string }> = {
  [REPORT_2026_LANGUAGE_FILES.en.filename.toLowerCase()]: {
    href: "/download/report/2026",
    label: "GIRAI 2026 report",
  },
  [REPORT_2026_LANGUAGE_FILES.es.filename.toLowerCase()]: {
    href: "/download/report/2026?lang=es",
    label: "GIRAI 2026 report (Español)",
  },
  [REPORT_2026_LANGUAGE_FILES.fr.filename.toLowerCase()]: {
    href: "/download/report/2026?lang=fr",
    label: "GIRAI 2026 report (Français)",
  },
  "girai-2026-report.pdf": {
    href: "/download/report/2026",
    label: "GIRAI 2026 report",
  },
  "girai-2024-report.pdf": {
    href: "/download/report/2024",
    label: "GIRAI 2024 report",
  },
  "girai-2026-methodology.pdf": {
    href: "/download/methodology/2026",
    label: "GIRAI 2026 methodology",
  },
  "girai-2024-methodology.pdf": {
    href: "/download/methodology/2024",
    label: "GIRAI 2024 methodology",
  },
};

const GIRAI_HOSTS = ["globalcenter.ai", "girai.global", "global.responsible.ai"];
const GIRAI_PATH_MARKER = "girai-global-index-downloads";

/** "regional brief", or a brief named as GIRAI's own. */
const REGIONAL_BRIEF =
  /\bregional briefs?\b|\b(?:girai|global index)\b.*\bbriefs?\b|\bbriefs?\b.*\b(?:girai|global index)\b/i;

export function isRegionalBriefName(text: string): boolean {
  // File names separate words with _ - . or %20, which \b does not see.
  return REGIONAL_BRIEF.test(text.replace(/(?:[_.+-]|%20|\s)+/g, " "));
}

function isPdfName(text: string): boolean {
  return /\.pdf\s*$/i.test(text.trim());
}

export type LinkDecision =
  | { action: "keep"; href: string }
  | { action: "rewrite"; href: string; label?: string }
  | { action: "unlink" };

export function classifyHref(rawHref: string): LinkDecision {
  const href = rawHref.trim();
  if (!href) return { action: "unlink" };

  if (href.startsWith("/") && !href.startsWith("//")) {
    const path = href.split(/[?#]/)[0];
    if (/\.pdf$/i.test(path)) return pdfDecision(path, true);
    const resolved = resolveSitePath(href);
    if (!resolved) return { action: "unlink" };
    return resolved === href
      ? { action: "keep", href }
      : { action: "rewrite", href: resolved };
  }

  let url: URL;
  try {
    url = new URL(href.startsWith("//") ? `https:${href}` : href);
  } catch {
    // Not a URL and not a site path: a bare filename, "www.…" or similar.
    return isPdfName(href) || isRegionalBriefName(href)
      ? { action: "unlink" }
      : { action: "keep", href };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return url.protocol === "mailto:"
      ? { action: "keep", href }
      : { action: "unlink" };
  }
  if (/\.pdf$/i.test(url.pathname)) {
    const host = url.hostname.toLowerCase();
    const owned =
      GIRAI_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) ||
      url.pathname.includes(GIRAI_PATH_MARKER);
    return pdfDecision(url.pathname, owned, href);
  }
  return { action: "keep", href };
}

function pdfDecision(
  pathname: string,
  owned: boolean,
  externalHref?: string
): LinkDecision {
  let name = pathname.split("/").pop() ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    // Keep the raw name.
  }
  const main = MAIN_DOWNLOAD_PDFS[name.toLowerCase()];
  if (main) return { action: "rewrite", href: main.href, label: main.label };
  if (owned || !externalHref || isRegionalBriefName(name)) {
    return { action: "unlink" };
  }
  return { action: "keep", href: externalHref };
}

/** Link text that is itself a file name or a brief carries no meaning once unlinked. */
function isCitationOnlyLabel(label: string): boolean {
  return isPdfName(label) || isRegionalBriefName(label);
}

/* -------------------------------------------------------------------------- */
/* Sources lists                                                              */
/* -------------------------------------------------------------------------- */

/**
 * A web-search citation (`source-url` part) as it may be shown, or null to hide
 * it. file_search citations arrive as `source-document` parts and are never
 * shown at all.
 */
export function toDisplayableSourceUrl(
  url: string,
  title: string | undefined
): { href: string; title: string } | null {
  const decision = classifyHref(url);
  if (decision.action === "unlink") return null;
  // A title that is a file or brief name is only shown when the link maps to
  // a report or methodology page with a proper label.
  const fileTitle = title !== undefined && isCitationOnlyLabel(title);
  if (decision.action === "rewrite") {
    const label = fileTitle ? decision.label : (title ?? decision.label);
    return label ? { href: decision.href, title: label } : null;
  }
  if (fileTitle) return null;
  return { href: decision.href, title: title ?? decision.href };
}

/** Tool-result sources (SourcesFooter) with PDF files and dead paths removed. */
export function filterDisplayableSources(sources: GiraiSource[]): GiraiSource[] {
  const out: GiraiSource[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (typeof source?.href !== "string" || typeof source.label !== "string") {
      continue;
    }
    const decision = classifyHref(source.href);
    if (decision.action === "unlink") continue;
    const href = decision.href;
    const label =
      decision.action === "rewrite" && isCitationOnlyLabel(source.label)
        ? (decision.label ?? source.label)
        : source.label;
    if (isRegionalBriefName(label) && source.kind !== "evidence") continue;
    const key = `${source.kind}:${href}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...source,
      href,
      label,
      external: /^https?:\/\//i.test(href),
    });
  }
  return out;
}

/** True for stream/message source parts that must never reach the user. */
export function isHiddenSourcePart(part: {
  type: string;
  sourceType?: string;
  url?: string;
  title?: string;
}): boolean {
  if (part.type === "source-document") return true;
  if (part.type === "source") {
    if (part.sourceType !== "url") return true;
    return toDisplayableSourceUrl(part.url ?? "", part.title) === null;
  }
  if (part.type === "source-url") {
    return toDisplayableSourceUrl(part.url ?? "", part.title) === null;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Prose                                                                      */
/* -------------------------------------------------------------------------- */

const URL_CHARS = String.raw`[^\s<>()\[\]"'\`]`;
const PROSE_TOKENS = new RegExp(
  [
    // 1. Markdown link or image: ![alt](href "title") / [text](<href>)
    String.raw`(!?)\[([^\]\n]*)\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"\n]*")?\s*\)`,
    // 2. Autolink: <https://…>
    String.raw`<(https?:\/\/[^>\s]+)>`,
    // 3. Bare PDF URL (other bare URLs are left alone)
    String.raw`(https?:\/\/${URL_CHARS}*?\.pdf(?:[?#]${URL_CHARS}*)?)(?=[\s.,;:!?)\]]|$)`,
    // 4. Parenthetical / bracketed citation naming a PDF file or a brief.
    //    Ones holding a URL are left to rule 3, which keeps third-party PDFs.
    //    Brief mentions only count in a short, citation-sized parenthetical.
    String.raw`[ \t]*\((?![^()\n]*:\/\/)(?:[^()\n]*?\.pdf\b[^()\n]*|[^()\n]{0,50}regional[\s_-]*briefs?\b[^()\n]{0,30})\)`,
    String.raw`[ \t]*\[(?![^\[\]\n]*:\/\/)(?:[^\[\]\n]*?\.pdf\b[^\[\]\n]*|[^\[\]\n]{0,50}regional[\s_-]*briefs?\b[^\[\]\n]{0,30})\](?!\()`,
    // 5. Quoted or code-formatted file name, possibly with spaces
    String.raw`[\`"“'‘]([^\`"“”'‘’\n]{1,120}?\.pdf)[\`"”'’]`,
    // 6. Bare file name
    String.raw`(?<![\w/.:%@-])([\w][\w().,&-]*\.pdf)\b(?![\w/-])`,
  ].join("|"),
  "gi"
);

// Raw file_search markers, e.g. 【4:0†Africa brief.pdf】.
const FILE_CITATION = /[ \t]*【[^】\n]*】/g;
const UNTERMINATED_FILE_CITATION = /[ \t]*【[^】\n]*$/;
// Mid-stream, a file name may be cut off right before "pdf".
const PARTIAL_PDF_NAME = /[ \t]*[\w][\w().,&-]*\.(?:p|pd)$/i;

const LIST_ITEM = /^(\s*(?:[-*+]|\d+[.)])\s+)(.*)$/;
const SOURCES_LABEL = /^\s*(?:\*\*|__)?\s*sources?\s*:?\s*(?:\*\*|__)?\s*:?\s*/i;
const SOURCES_HEADING = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?\s*sources?\s*:?\s*(?:\*\*|__)?\s*:?\s*$/i;
const CITATION_RESIDUE = /^[\s*_.,;:·•–—()-]*(?:(?:\*\*|__)?\s*sources?\s*:?\s*(?:\*\*|__)?)?[\s*_.,;:·•–—()-]*$/i;
// Words a brief's name is made of. A line made only of these, around
// "brief", is a citation of the brief rather than content.
const BRIEF_NAME_WORDS = new Set(
  (
    "girai global index on responsible ai regional brief briefs the of for and " +
    "edition 2nd second 1st first report published africa african sub saharan " +
    "asia asian oceania europe european latam latin america americas caribbean " +
    "middle east mena north northern south southern central west western " +
    "eastern pacific"
  ).split(" ")
);

function mainPdfLink(fileName: string): string {
  const main = MAIN_DOWNLOAD_PDFS[fileName.trim().toLowerCase()];
  return main ? `[${main.label}](${main.href})` : "";
}

function replaceToken(match: string, ...groups: unknown[]): string {
  const [bang, label, linkHref, autolink, barePdfUrl, quotedName, bareName] =
    groups as (string | undefined)[];

  if (linkHref !== undefined && label !== undefined) {
    const decision = classifyHref(linkHref);
    if (decision.action === "keep") return match;
    if (bang) return "";
    if (decision.action === "rewrite") {
      const text = isCitationOnlyLabel(label) ? (decision.label ?? label) : label;
      return `[${text}](${decision.href})`;
    }
    return isCitationOnlyLabel(label) ? "" : label;
  }

  const url = autolink ?? barePdfUrl;
  if (url !== undefined) {
    const decision = classifyHref(url);
    if (decision.action === "keep") return match;
    if (decision.action === "rewrite") {
      return `[${decision.label ?? decision.href}](${decision.href})`;
    }
    return "";
  }

  // A named main report / methodology file becomes a link to its download
  // page; any other file name, and citation parentheticals, are dropped.
  const fileName = quotedName ?? bareName;
  return fileName ? mainPdfLink(fileName) : "";
}

function tidy(line: string): string {
  return line
    .replace(/(\S)[ \t]{2,}/g, "$1 ")
    .replace(/[ \t]+([.,;:!?)\]])/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]+$/, "");
}

/**
 * Removes PDF and regional-brief citations from assistant markdown and fixes
 * or unlinks links to paths that do not exist. Safe on partial (streaming)
 * text: unfinished file citations and half-typed file names are held back
 * until they complete.
 */
export function sanitizeAssistantMarkdown(
  text: string,
  options: { streaming?: boolean } = {}
): string {
  if (!text) return text;
  let input = text.replace(FILE_CITATION, "");
  if (options.streaming) {
    input = input
      .replace(UNTERMINATED_FILE_CITATION, "")
      .replace(PARTIAL_PDF_NAME, "");
  }

  const out: string[] = [];
  let inFence = false;
  for (const line of input.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }

    const replaced = line.replace(PROSE_TOKENS, replaceToken);
    if (replaced === line) {
      if (!isBriefCitationLine(line)) out.push(line);
      continue;
    }
    const cleaned = tidy(replaced);
    const body = LIST_ITEM.exec(cleaned)?.[2] ?? cleaned;
    if (CITATION_RESIDUE.test(body) || isBriefCitationLine(cleaned)) continue;
    out.push(cleaned);
  }

  return dropEmptySourcesHeadings(out).join("\n");
}

/**
 * "- GIRAI 2026 Africa Regional Brief" or "Source: Asia brief (2026)": a list
 * item or Source line that only names a brief. Lines with a link, a figure or
 * any other words are content and stay.
 */
function isBriefCitationLine(line: string): boolean {
  const item = LIST_ITEM.exec(line);
  const isSourceLine = SOURCES_LABEL.test(line) && !SOURCES_HEADING.test(line);
  if (!item && !isSourceLine) return false;
  const body = (item ? item[2] : line).replace(SOURCES_LABEL, "");
  if (/\]\(|:\/\//.test(body) || !/\bbriefs?\b/i.test(body)) return false;
  const words = body
    .toLowerCase()
    .replace(/[*_`"“”'‘’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words.every(
    (w) => BRIEF_NAME_WORDS.has(w) || /^(?:19|20)\d\d$/.test(w)
  );
}

function dropEmptySourcesHeadings(lines: string[]): string[] {
  const out = [...lines];
  for (let i = out.length - 1; i >= 0; i--) {
    if (!SOURCES_HEADING.test(out[i])) continue;
    let j = i + 1;
    while (j < out.length && out[j].trim() === "") j++;
    const next = out[j];
    const sectionEnded =
      next === undefined || /^\s*#{1,6}\s/.test(next) || SOURCES_HEADING.test(next);
    if (sectionEnded) out.splice(i, j - i);
  }
  return out;
}
