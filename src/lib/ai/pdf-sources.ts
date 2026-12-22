import { REPORT_2026_LANGUAGE_FILES } from "@/lib/data-download/config";
import { resolveSitePath, toSitePath } from "./site-routes";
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
 *   their link rather than 404. That includes site links not written
 *   root-relative ("./regions/x", "https://www.global-index.ai/regions/x",
 *   "https://www.globalcenter.ai/dimensions/x" — see toSitePath), which are
 *   rendered root-relative.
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

const GIRAI_HOSTS = [
  "global-index.ai",
  "globalcenter.ai",
  "girai.global",
  "global.responsible.ai",
];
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

  const sitePath = toSitePath(href);
  if (sitePath !== null) {
    const path = sitePath.split(/[?#]/)[0];
    if (/\.pdf$/i.test(path)) return pdfDecision(path, true);
    const resolved = resolveSitePath(sitePath);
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
// "Source: …" / "**Sources:** …" — a citation line with its entries inline.
const SOURCES_LINE = /^\s*(?:\*\*|__)?\s*sources?\s*(?:\*\*|__)?\s*:/i;
const CITATION_RESIDUE = /^[\s*_.,;:·•–—()-]*(?:(?:\*\*|__)?\s*sources?\s*:?\s*(?:\*\*|__)?)?[\s*_.,;:·•–—()-]*$/i;
// A line that closes a Sources section: another heading, a bold-only
// heading line, or a horizontal rule.
const SECTION_BREAK = /^\s*(?:#{1,6}\s|(?:\*\*|__)[^*_\n]+(?:\*\*|__):?\s*$|(?:-{3,}|\*{3,}|_{3,})\s*$)/;
const BRIEF_WORD = /\bbriefs?\b/i;
const MD_LINK = /!?\[([^\]\n]*)\]\(([^)\n]*)\)/g;
// Words a brief's name is made of. Text opening with only these, up to
// "brief", is the brief's name ("[Africa] regional data brief",
// "GIRAI Asia Analysis Brief") rather than a sentence about it.
const BRIEF_NAME_WORDS = new Set(
  (
    "girai global index on responsible ai regional brief briefs the of for and " +
    "edition 2nd second 1st first report published africa african sub saharan " +
    "asia asian oceania europe european latam latin america americas caribbean " +
    "middle east mena north northern south southern central west western " +
    "eastern pacific data analysis analytical associated accompanying related " +
    "companion policy region regions subregional subregion gcc arab world"
  ).split(" ")
);
// "– file name:" / "(file name: )" left behind once a file name is stripped.
const EMPTY_FILE_LABEL =
  /[ \t]*\([ \t]*(?:pdf[ \t]+)?file[ \t]?names?[ \t]*:?[ \t]*\)|[ \t]*(?:[–—,;]|\s-)?[ \t]*\b(?:pdf[ \t]+)?file[ \t]?names?[ \t]*:[ \t]*(?=$|[,;.)\]])/gi;
// The assistant has no user uploads: its files are the published reports.
const UPLOADED_FILES =
  /\b(?:(?:the\s+)?(?:files?|documents?|pdfs?|copies)\s+(?:that\s+)?you(?:'ve|’ve|\s+have)?\s+(?:already\s+)?(?:uploaded|provided|shared|attached)|your\s+uploaded\s+(?:files?|documents?|pdfs?)|(?:the\s+)?uploaded\s+(?:files?|documents?|pdfs?))\b/gi;
// "… and associated brief", "(see the Africa brief)" trailing a kept Sources entry.
const BRIEF_CLAUSE =
  /[ \t]*(?:[,;]|\band\b|&|\bplus\b|\bincluding\b|\bwith\b)[ \t]+(?:the[ \t]+)?(?:[\w-]+[ \t]+){0,3}briefs?\b|[ \t]*\([^()\n]*\bbriefs?\b[^()\n]*\)/gi;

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
 * until they complete, and every rule works line by line, so a line that is
 * still arriving is at worst hidden until it reads as content.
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
  // Inside a Sources section every line is a citation, so any brief there goes.
  let inSources = false;
  let sourcesHasItems = false;
  let prevBlank = false;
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

    const blank = line.trim() === "";
    if (SOURCES_HEADING.test(line)) {
      inSources = true;
      sourcesHasItems = false;
    } else if (
      inSources &&
      !blank &&
      (SECTION_BREAK.test(line) ||
        (prevBlank && sourcesHasItems && !LIST_ITEM.test(line) && !/^\s/.test(line)))
    ) {
      inSources = false;
    }
    prevBlank = blank;
    if (blank || SOURCES_HEADING.test(line)) {
      out.push(line);
      continue;
    }
    if (inSources) sourcesHasItems = true;

    const stripped = line.replace(PROSE_TOKENS, replaceToken);
    // Only where a file name was just removed, so "the file names:" before
    // a list in ordinary prose is left alone.
    const replaced = (
      stripped === line ? line : stripped.replace(EMPTY_FILE_LABEL, "")
    ).replace(UPLOADED_FILES, uploadedFilesPhrase);
    const changed = replaced !== line;
    const cleaned = changed ? tidy(replaced) : line;
    const body = LIST_ITEM.exec(cleaned)?.[2] ?? cleaned;
    if (changed && CITATION_RESIDUE.test(body)) continue;
    const sourceContext = inSources || SOURCES_LINE.test(line);
    if (isBriefCitationLine(cleaned, sourceContext, changed)) continue;
    out.push(sourceContext ? dropBriefClauses(cleaned) : cleaned);
  }

  return dropEmptySourcesHeadings(out).join("\n");
}

function uploadedFilesPhrase(match: string): string {
  const phrase = "the published GIRAI reports";
  return /^[A-Z]/.test(match) ? `T${phrase.slice(1)}` : phrase;
}

/** Text with markdown emphasis, quotes and [Region] brackets removed. */
function plainText(text: string): string {
  return text.replace(/[*_`"“”'‘’[\]]/g, " ");
}

/**
 * For text that opens with a brief's name ("Africa Data Brief: …",
 * "[Asia] regional analysis brief", "GIRAI 2026 LATAM brief (…)"), what
 * follows the name; otherwise null.
 */
function afterBriefName(text: string): string | null {
  const plain = plainText(text);
  const m = BRIEF_WORD.exec(plain);
  if (!m) return null;
  const words = plain
    .slice(0, m.index)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const isName = words.every(
    (w) => BRIEF_NAME_WORDS.has(w) || /^(?:19|20)\d\d$/.test(w)
  );
  return isName ? plain.slice(m.index + m[0].length) : null;
}

/**
 * True when text is a brief's name, alone or followed by a description:
 * "Africa Data Brief (regional and subregional …)", "[Africa] regional data
 * brief: framework coverage …". A sentence that goes on after the name ("The
 * Africa brief counted 37 …") is not. Outside a Sources section a
 * description holding figures is treated as content and kept.
 */
function isBriefTitle(text: string, sourceContext: boolean): boolean {
  const rest = afterBriefName(text)?.trim();
  if (rest === undefined) return false;
  if (rest === "" || /^[.,;]*$/.test(rest)) return true;
  if (!/^(?:[(:–—|]|-\s)/.test(rest)) return false;
  return sourceContext || !/\d/.test(rest.replace(/\b(?:19|20)\d\d\b/g, ""));
}

/**
 * A line that cites a regional brief rather than saying anything:
 * - in a Sources section (or a "Source: …" line), any entry naming a brief
 *   that has no link, or whose only links are labelled as the brief;
 * - elsewhere, a list item (or a line left over from a stripped file name)
 *   that is a brief's name, optionally with a short description.
 * Body prose that mentions a brief is content and stays.
 */
function isBriefCitationLine(
  line: string,
  sourceContext: boolean,
  changed: boolean
): boolean {
  const item = LIST_ITEM.exec(line);
  const body = (item ? item[2] : line).replace(SOURCES_LABEL, "");
  if (!BRIEF_WORD.test(body)) return false;

  const links = [...body.matchAll(MD_LINK)];
  const outsideLinks = body.replace(MD_LINK, " ");
  if (links.length > 0 || /:\/\//.test(outsideLinks)) {
    if (!sourceContext && !item) return false;
    // Purely a brief citation, even though it carries a link.
    return (
      !/:\/\//.test(outsideLinks) &&
      links.every(
        ([, label]) => isRegionalBriefName(label) || isBriefTitle(label, true)
      ) &&
      (BRIEF_WORD.test(links.map(([, label]) => label).join(" ")) ||
        isBriefTitle(outsideLinks, true))
    );
  }
  if (sourceContext) return true;
  if (!item && !changed) return false;
  return isBriefTitle(body, false);
}

/** A kept Sources entry loses any trailing "… and associated brief". */
function dropBriefClauses(line: string): string {
  const linkFree = line.replace(MD_LINK, "");
  if (!BRIEF_WORD.test(linkFree)) return line;
  // Only touch text outside links, so a link label is never cut.
  const parts = line.split(/(!?\[[^\]\n]*\]\([^)\n]*\))/);
  return tidy(
    parts
      .map((part, i) => (i % 2 === 1 ? part : part.replace(BRIEF_CLAUSE, "")))
      .join("")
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
      next === undefined ||
      SECTION_BREAK.test(next) ||
      SOURCES_HEADING.test(next);
    if (sectionEnded) out.splice(i, j - i);
  }
  return out;
}
