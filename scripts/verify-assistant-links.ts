/**
 * Standalone checks for the assistant's sources and links. Not wired into the
 * build; run with:
 *
 *   pnpm exec tsx scripts/verify-assistant-links.ts
 *
 * (a) PDF / regional-brief citations are removed from prose, source parts,
 *     Sources lists, saved chats and the issue-report preview, while country,
 *     region, indicator, dimension, methodology, takeaways, main-report,
 *     evidence and web-search links survive.
 * (b) Every internal URL the assistant can produce — tool sources, card links,
 *     instruction examples — resolves to a real src/app route with a valid
 *     slug and case.
 * (c) Every region and dimension link, in every form the model writes it
 *     (root-relative, on the production or another GIRAI host, ./ or ../,
 *     singular section, by name), renders as a root-relative link to a page
 *     the region / dimension route's own generateStaticParams builds — through
 *     the markdown sanitizer, the link renderer, the Sources drawer and the
 *     tool Sources footer. Regions without a page link the closest real one.
 */
import { existsSync, readdirSync } from "node:fs";
import Module from "node:module";
import path from "node:path";
import { DIMENSIONS, INDICATORS } from "@/data/2026/taxonomy";
import {
  getAllCountries,
  getAllEvidenceItems,
  getRegions,
  getSubregions,
} from "@/lib/girai/data";
import { regionToSlug } from "@/lib/regions";
import {
  CITATION_DOWNLOAD_TARGETS,
  getCitationDownloadPath,
} from "@/lib/data-download/citation-links";
import { buildGiraiInstructions } from "@/lib/ai/instructions";
import {
  classifyHref,
  filterDisplayableSources,
  isHiddenSourcePart,
  sanitizeAssistantMarkdown,
  toDisplayableSourceUrl,
} from "@/lib/ai/pdf-sources";
import { REGION_SLUGS, resolveSitePath } from "@/lib/ai/site-routes";
import type { GiraiSource } from "@/lib/ai/types";
import { compareCountriesTool } from "@/lib/ai/tools/compare-countries";
import { getAveragesTool } from "@/lib/ai/tools/get-averages";
import { getEditionComparisonTool } from "@/lib/ai/tools/get-edition-comparison";
import { getEvidenceStatisticsTool } from "@/lib/ai/tools/get-evidence-statistics";
import { getLeaderboardTool } from "@/lib/ai/tools/get-leaderboard";
import { getRegionSummaryTool } from "@/lib/ai/tools/get-region-summary";
import { getSubregionSummaryTool } from "@/lib/ai/tools/get-subregion-summary";
import { lookupCountryTool } from "@/lib/ai/tools/lookup-country";
import { lookupIndicatorTool } from "@/lib/ai/tools/lookup-indicator";
import { searchCountriesTool } from "@/lib/ai/tools/search-countries";
import { searchEvidenceTool } from "@/lib/ai/tools/search-evidence";

const ROOT = path.resolve(__dirname, "..");
let passed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed++;
  } else {
    failures.push(
      detail === undefined ? name : `${name}\n      ${JSON.stringify(detail)}`
    );
  }
}

function section(title: string) {
  console.log(`\n## ${title}`);
}

/* ========================================================================== */
/* (a) PDF / regional-brief filtering                                         */
/* ========================================================================== */

section("PDF and regional-brief filtering");

const md = (text: string, streaming = false) =>
  sanitizeAssistantMarkdown(text, { streaming });

const proseCases: Array<{
  name: string;
  input: string;
  absent?: string[];
  present?: string[];
  exact?: string;
  streaming?: boolean;
}> = [
  {
    name: "bare regional brief file name dropped",
    input: "Africa leads on binding law GIRAI_Africa_Regional_Brief_2026.pdf.",
    exact: "Africa leads on binding law.",
  },
  {
    name: "parenthetical PDF citation dropped",
    input: "Coverage grew 88% (Source: Asia Regional Brief.pdf, p. 4) since 2024.",
    exact: "Coverage grew 88% since 2024.",
  },
  {
    name: "parenthetical brief citation without a file name dropped",
    input: "Southern Africa leads (GIRAI Africa Regional Brief, 2026).",
    exact: "Southern Africa leads.",
  },
  {
    name: "long parenthetical that discusses a brief kept",
    input:
      "Figures differ (the regional briefs counted draft bills as binding, which the live dataset now excludes by default).",
    exact:
      "Figures differ (the regional briefs counted draft bills as binding, which the live dataset now excludes by default).",
  },
  {
    name: "bracketed file citation dropped",
    input: "Coverage grew [Africa-brief.pdf] since 2024.",
    exact: "Coverage grew since 2024.",
  },
  {
    name: "raw file_search marker dropped",
    input: "Coverage grew 【4:0†GIRAI_LATAM_Brief.pdf】 since 2024.",
    exact: "Coverage grew since 2024.",
  },
  {
    name: "quoted file name with spaces dropped",
    input: 'See "Middle East Regional Brief 2026.pdf" for detail.',
    exact: "See for detail.",
  },
  {
    name: "link to a regional brief PDF on a GIRAI host unlinked, label dropped",
    input:
      "- [Africa Regional Brief](https://www.globalcenter.ai/files/Africa-Regional-Brief.pdf)\n- [Nigeria](/countries/NGA)",
    exact: "- [Nigeria](/countries/NGA)",
  },
  {
    name: "link to an unknown site PDF keeps its text only",
    input: "Read [the regional analysis](/downloads/asia-2026.pdf) for more.",
    exact: "Read the regional analysis for more.",
  },
  {
    name: "main report PDF rewritten to its download page",
    input: "Read [the report](/downloads/Global-Index-on-Responsible-AI-2026.pdf).",
    exact: "Read [the report](/download/report/2026).",
  },
  {
    name: "methodology PDF named bare becomes a methodology download link",
    input: "Weights are set out in GIRAI-2026-methodology.pdf.",
    exact: "Weights are set out in [GIRAI 2026 methodology](/download/methodology/2026).",
  },
  {
    name: "translated report PDF keeps its language",
    input: "[Informe](/downloads/Indice-Global-de-IA-Responsable-2026.pdf)",
    exact: "[Informe](/download/report/2026?lang=es)",
  },
  {
    name: "bare GIRAI-hosted PDF URL dropped",
    input: "Source: https://storage.googleapis.com/girai-global-index-downloads/briefs/africa.pdf",
    exact: "",
  },
  {
    name: "Sources list: brief entries removed, site links kept, empty heading kept with items",
    input: [
      "Nigeria scores 45.9.",
      "",
      "**Sources**",
      "- GIRAI 2026 Africa Regional Brief",
      "- Africa brief (2026)",
      "- Regional brief: Asia",
      "- [Nigeria country profile](/countries/NGA)",
      "- [Africa region overview](/regions/africa)",
      "- [Gender Equality](/indicators/gender-equality)",
      "- [Trust and Safety](/dimensions/trust-safety)",
      "- [Methodology](/methodology)",
      "- [Key takeaways](/takeaways)",
      "- [GIRAI 2026 report](/download/report/2026)",
      "- [Methodology download](/download/methodology)",
      "- [National AI Strategy](https://www.ncc.gov.ng/docs/national-ai-strategy.pdf)",
      "- [Reuters, Nov 2026](https://www.reuters.com/technology/ai-law-2026-11-02/)",
    ].join("\n"),
    absent: ["Regional Brief", "Africa brief", "Regional brief"],
    present: [
      "**Sources**",
      "[Nigeria country profile](/countries/NGA)",
      "[Africa region overview](/regions/africa)",
      "[Gender Equality](/indicators/gender-equality)",
      "[Trust and Safety](/dimensions/trust-safety)",
      "[Methodology](/methodology)",
      "[Key takeaways](/takeaways)",
      "[GIRAI 2026 report](/download/report/2026)",
      "[Methodology download](/download/methodology)",
      "[National AI Strategy](https://www.ncc.gov.ng/docs/national-ai-strategy.pdf)",
      "[Reuters, Nov 2026](https://www.reuters.com/technology/ai-law-2026-11-02/)",
    ],
  },
  {
    name: "Sources heading removed when every entry was a PDF",
    input: "Answer.\n\n**Sources**\n- Africa_Regional_Brief.pdf\n- GIRAI Asia Regional Brief",
    exact: "Answer.\n",
  },
  {
    name: "content bullet mentioning a brief is kept",
    input: "- The Africa regional brief counted 37 of 170 frameworks as binding.",
    exact: "- The Africa regional brief counted 37 of 170 frameworks as binding.",
  },
  {
    name: "third-party evidence PDF kept",
    input: "See [the strategy](https://www.gov.uk/ai/National_AI_Strategy.pdf) (2021).",
    exact: "See [the strategy](https://www.gov.uk/ai/National_AI_Strategy.pdf) (2021).",
  },
  {
    name: "parenthetical holding a third-party PDF URL kept",
    input: "Adopted in 2021 (see https://www.gov.uk/ai/strategy.pdf).",
    exact: "Adopted in 2021 (see https://www.gov.uk/ai/strategy.pdf).",
  },
  {
    name: "lowercase ISO3 normalised",
    input: "[Norway](/countries/nor)",
    exact: "[Norway](/countries/NOR)",
  },
  {
    name: "non-existent site paths unlinked, a subregion links its region",
    input:
      "[South America](/subregions/south-america), [Item](/evidence/NGA-1:framework:1), [Asia](/regions/Asia and Oceania), [X](/indicators/not-real), [Y](/download/report/2025)",
    exact:
      "[South America](/regions/south-and-central-america), Item, [Asia](/regions/Asia and Oceania), X, Y",
  },
  {
    name: "code fences untouched",
    input: "```\nreport.pdf\n```",
    exact: "```\nreport.pdf\n```",
  },
  {
    name: "streaming: half-typed file name held back",
    input: "Coverage grew GIRAI_Africa_Brief.pd",
    exact: "Coverage grew",
    streaming: true,
  },
  {
    name: "streaming: unterminated file marker held back",
    input: "Coverage grew 【4:0†Africa",
    exact: "Coverage grew",
    streaming: true,
  },
  {
    name: "streaming: incomplete site link left for Streamdown",
    input: "See [Nigeria](/countries/NG",
    exact: "See [Nigeria](/countries/NG",
    streaming: true,
  },
  // QA on 42ac3cc: brief entries with a description survived in Sources.
  {
    name: "QA: [Africa]/[Asia] brief entries with descriptions stripped from Sources",
    input: [
      "Africa and Asia both expanded framework coverage.",
      "",
      "**Sources**",
      "- GIRAI 2026 report: Global findings and regional patterns",
      "- [Africa] regional data brief: framework coverage, implementation rates, and binding vs non-binding shares across Africa.",
      "- [Asia] regional analysis brief: Middle East and Asia–Oceania framework growth and implementation gaps.",
      "- [GIRAI 2026 report](/download/report/2026)",
      "- [Africa](/regions/africa)",
    ].join("\n"),
    exact: [
      "Africa and Asia both expanded framework coverage.",
      "",
      "**Sources**",
      "- GIRAI 2026 report: Global findings and regional patterns",
      "- [GIRAI 2026 report](/download/report/2026)",
      "- [Africa](/regions/africa)",
    ].join("\n"),
  },
  {
    name: "QA: parenthetical-described Data/Analysis Brief entries stripped",
    input: [
      "### Sources",
      "- Africa Data Brief (regional and subregional framework coverage, 2026)",
      "- Asia Analysis Brief (framework growth across the Middle East and Asia)",
      "- [Methodology](/methodology)",
    ].join("\n"),
    exact: "### Sources\n- [Methodology](/methodology)",
  },
  {
    name: "QA: 'GIRAI Africa Data Brief: …' stripped from Sources:",
    input: [
      "Sources:",
      "1. GIRAI Africa Data Brief: regional and subregional findings on framework adoption",
      "2. [Asia and Oceania](/regions/asia-and-oceania)",
      "3. [South and Central America](/regions/south-and-central-america)",
    ].join("\n"),
    exact: [
      "Sources:",
      "2. [Asia and Oceania](/regions/asia-and-oceania)",
      "3. [South and Central America](/regions/south-and-central-america)",
    ].join("\n"),
  },
  {
    name: "QA: 'associated brief' entries stripped, heading removed when emptied",
    input: [
      "Africa leads on binding law.",
      "",
      "**Sources:**",
      "- Africa region and associated brief",
      "- Africa regional findings and sub-regional analysis: Africa region and associated brief",
    ].join("\n"),
    exact: "Africa leads on binding law.\n",
  },
  {
    name: "Sources entry with a site link keeps the link, drops 'and associated brief'",
    input: "**Sources**\n- [Africa region overview](/regions/africa) and associated brief",
    exact: "**Sources**\n- [Africa region overview](/regions/africa)",
  },
  {
    name: "Sources entry that only links a brief name is dropped even with a URL",
    input: [
      "**Sources**",
      "- [Africa Data Brief](https://www.globalcenter.ai/africa-data-brief)",
      "- [Reuters, Nov 2026](https://www.reuters.com/technology/ai-law-2026-11-02/)",
    ].join("\n"),
    exact:
      "**Sources**\n- [Reuters, Nov 2026](https://www.reuters.com/technology/ai-law-2026-11-02/)",
  },
  {
    name: "mixed Sources: site, report, evidence and web links survive beside stripped briefs",
    input: [
      "Answer text.",
      "",
      "## Sources",
      "- [Nigeria](/countries/NGA)",
      "- Africa Data Brief: binding vs non-binding shares",
      "- [Trust and Safety](/dimensions/trust-safety)",
      "- LATAM Data Brief (Latin America and Caribbean)",
      "- [GIRAI 2026 report](/download/report/2026)",
      "- [Methodology](/methodology)",
      "- [Evidence for Nigeria](/evidence?country=NGA)",
      "- [National AI Strategy](https://www.ncc.gov.ng/docs/national-ai-strategy.pdf)",
      "- [Reuters, Nov 2026](https://www.reuters.com/technology/ai-law-2026-11-02/)",
      "- Asia brief — Middle East and Asia–Oceania",
      "",
      "## Next steps",
      "- The Asia brief counted 38 countries in its grouping.",
    ].join("\n"),
    exact: [
      "Answer text.",
      "",
      "## Sources",
      "- [Nigeria](/countries/NGA)",
      "- [Trust and Safety](/dimensions/trust-safety)",
      "- [GIRAI 2026 report](/download/report/2026)",
      "- [Methodology](/methodology)",
      "- [Evidence for Nigeria](/evidence?country=NGA)",
      "- [National AI Strategy](https://www.ncc.gov.ng/docs/national-ai-strategy.pdf)",
      "- [Reuters, Nov 2026](https://www.reuters.com/technology/ai-law-2026-11-02/)",
      "",
      "## Next steps",
      "- The Asia brief counted 38 countries in its grouping.",
    ].join("\n"),
  },
  {
    name: "Sources heading followed by another heading is removed once emptied",
    input: "Text.\n\n**Sources**\n- Africa Data Brief\n\n### Related\n- [Africa](/regions/africa)",
    exact: "Text.\n\n### Related\n- [Africa](/regions/africa)",
  },
  {
    name: "Sources section ends at a following paragraph",
    input: [
      "**Sources**",
      "- [Africa](/regions/africa)",
      "",
      "The Africa data brief: a useful read on binding law.",
    ].join("\n"),
    exact: [
      "**Sources**",
      "- [Africa](/regions/africa)",
      "",
      "The Africa data brief: a useful read on binding law.",
    ].join("\n"),
  },
  {
    name: "outside Sources: brief-citation list items dropped",
    input: [
      "Key reading:",
      "- Africa Data Brief (regional and subregional framework coverage)",
      "- **Asia Analysis Brief**",
      "- [Asia] regional analysis brief — framework growth",
      "- [Africa](/regions/africa)",
    ].join("\n"),
    exact: "Key reading:\n- [Africa](/regions/africa)",
  },
  {
    name: "outside Sources: body prose and content bullets mentioning a brief kept",
    input: [
      "The Africa Data Brief: figures there counted draft bills as binding.",
      "- The Africa regional brief counted 37 of 170 frameworks as binding.",
      "- Africa Data Brief: Southern Africa has 10 of 31 binding frameworks.",
      "Regional briefs group countries differently from GIRAI regions.",
    ].join("\n"),
    exact: [
      "The Africa Data Brief: figures there counted draft bills as binding.",
      "- The Africa regional brief counted 37 of 170 frameworks as binding.",
      "- Africa Data Brief: Southern Africa has 10 of 31 binding frameworks.",
      "Regional briefs group countries differently from GIRAI regions.",
    ].join("\n"),
  },
  {
    name: "QA: 'file name:' labels and 'files you've uploaded' cleaned",
    input: [
      "From the files you've uploaded, I can see three regional briefs:",
      "- Africa Data Brief – file name: GIRAI_Africa_Data_Brief_2026.pdf",
      "- LATAM Data Brief (Latin America and Caribbean) – file name: LATAM-brief.pdf",
      "- Asia Analysis Brief – file name: `Asia Analysis Brief.pdf`",
      "",
      "Read the [GIRAI 2026 report](/download/report/2026).",
    ].join("\n"),
    exact: [
      "From the published GIRAI reports, I can see three regional briefs:",
      "",
      "Read the [GIRAI 2026 report](/download/report/2026).",
    ].join("\n"),
  },
  {
    name: "dangling file-name labels removed from kept prose",
    input: [
      "The report (file name: GIRAI_notes.pdf) covers 135 countries.",
      "Details are in the annex, file name: annex-2026.pdf.",
      "This is set out in your uploaded files.",
      "Use the copies you've already uploaded here.",
    ].join("\n"),
    exact: [
      "The report covers 135 countries.",
      "Details are in the annex.",
      "This is set out in the published GIRAI reports.",
      "Use the published GIRAI reports here.",
    ].join("\n"),
  },
  {
    name: "'file name:' in ordinary prose kept",
    input: "The dataset's file name: see the download page.\nHere are the file names:",
    exact: "The dataset's file name: see the download page.\nHere are the file names:",
  },
  {
    name: "inline 'Source:' brief citation dropped; 'Sources of' prose kept",
    input: "Source: Africa Data Brief, p. 4\nSources of funding include the Africa brief: see the report.",
    exact: "Sources of funding include the Africa brief: see the report.",
  },
  {
    name: "streaming: partial brief entry in Sources held back, links kept",
    input: "**Sources**\n- [Nigeria](/countries/NGA)\n- Africa Data Brief: regional and sub",
    exact: "**Sources**\n- [Nigeria](/countries/NGA)",
    streaming: true,
  },
  {
    name: "streaming: partial body line about a brief completes intact",
    input: "- The Africa regional brief counted 37",
    exact: "- The Africa regional brief counted 37",
    streaming: true,
  },
  {
    name: "plain prose untouched",
    input: "Norway ranks 1st with 82.3; see [Norway](/countries/NOR).",
    exact: "Norway ranks 1st with 82.3; see [Norway](/countries/NOR).",
  },
];

for (const c of proseCases) {
  const out = md(c.input, c.streaming);
  if (c.exact !== undefined) check(`prose: ${c.name}`, out === c.exact, out);
  for (const s of c.absent ?? []) {
    check(`prose: ${c.name} — no "${s}"`, !out.includes(s), out);
  }
  for (const s of c.present ?? []) {
    check(`prose: ${c.name} — keeps "${s}"`, out.includes(s), out);
  }
}

// The "/regions/Asia and Oceania" case above: a markdown link with spaces in
// the href is not a link at all to the markdown parser, so it is left alone;
// the renderer's link component still guards hrefs it does parse.
check(
  "renderer guard: region slug with wrong case is normalised",
  classifyHref("/regions/Africa").action === "rewrite"
);

// Source parts (stream chunks and stored message parts).
check(
  "source-document part (file_search) hidden",
  isHiddenSourcePart({ type: "source-document", title: "GIRAI_2026_report.pdf" })
);
check(
  "stream source chunk of type document hidden",
  isHiddenSourcePart({ type: "source", sourceType: "document", title: "Asia brief.pdf" })
);
check(
  "web-search source kept",
  !isHiddenSourcePart({
    type: "source",
    sourceType: "url",
    url: "https://www.reuters.com/technology/eu-ai-act/",
    title: "EU AI Act enters into force",
  })
);
check(
  "web-search source that is a GIRAI regional brief hidden",
  isHiddenSourcePart({
    type: "source-url",
    url: "https://www.globalcenter.ai/s/GIRAI-Africa-Regional-Brief.pdf",
    title: "GIRAI Africa Regional Brief",
  })
);
check(
  "web-search source titled as a regional brief hidden",
  isHiddenSourcePart({
    type: "source-url",
    url: "https://example.org/news/girai",
    title: "Africa Regional Brief.pdf",
  })
);
check(
  "web-search third-party PDF kept",
  !isHiddenSourcePart({
    type: "source-url",
    url: "https://digital-strategy.ec.europa.eu/ai-act-summary.pdf",
    title: "AI Act summary",
  })
);
const rewrittenWebSource = toDisplayableSourceUrl(
  "https://www.globalcenter.ai/downloads/Global-Index-on-Responsible-AI-2026.pdf",
  "Global-Index-on-Responsible-AI-2026.pdf"
);
check(
  "web-search hit on the main report PDF points at the report download page",
  rewrittenWebSource?.href === "/download/report/2026" &&
    rewrittenWebSource.title === "GIRAI 2026 report",
  rewrittenWebSource
);

// Tool-result Sources footer.
const toolSources: GiraiSource[] = [
  { label: "Nigeria country profile", href: "/countries/NGA", kind: "country" },
  { label: "Africa region overview", href: "/regions/africa", kind: "region" },
  { label: "Gender Equality", href: "/indicators/gender-equality", kind: "indicator" },
  { label: "Trust and Safety", href: "/dimensions/trust-safety", kind: "dimension" },
  { label: "Methodology", href: "/methodology", kind: "report" },
  { label: "GIRAI 2026 report", href: "/download/report/2026", kind: "report" },
  {
    label: "National AI Strategy",
    href: "https://www.ncc.gov.ng/docs/national-ai-strategy.pdf",
    kind: "evidence",
    external: true,
  },
  { label: "Africa Regional Brief", href: "/downloads/africa-brief.pdf", kind: "report" },
  {
    label: "GIRAI_Asia_Regional_Brief.pdf",
    href: "https://www.globalcenter.ai/GIRAI_Asia_Regional_Brief.pdf",
    kind: "report",
    external: true,
  },
  { label: "Report PDF", href: "/downloads/GIRAI-2024-report.pdf", kind: "report" },
  { label: "South America", href: "/subregions/south-america", kind: "region" },
];
const footer = filterDisplayableSources(toolSources);
const footerHrefs = footer.map((s) => s.href);
check("footer keeps site, report, methodology and evidence sources", [
  "/countries/NGA",
  "/regions/africa",
  "/indicators/gender-equality",
  "/dimensions/trust-safety",
  "/methodology",
  "/download/report/2026",
  "https://www.ncc.gov.ng/docs/national-ai-strategy.pdf",
  "/download/report/2024",
  "/regions/south-and-central-america",
].every((h) => footerHrefs.includes(h)), footerHrefs);
check(
  "footer drops brief PDFs and dead paths",
  footer.length === 9 &&
    !footer.some((s) => /brief|subregions|\.pdf$/i.test(s.href) && s.kind !== "evidence"),
  footer
);

// Saved chats: legacy source-document parts are dropped on load, new ones on save.
async function checkChatHistory() {
  const store = new Map<string, string>();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const legacyParts = [
    { type: "text", text: "Coverage grew (Asia brief.pdf)." },
    { type: "source-document", sourceId: "x", mediaType: "text/plain", title: "Asia brief.pdf" },
    { type: "source-url", sourceId: "y", url: "https://www.reuters.com/a", title: "Reuters" },
  ];
  store.set(
    "girai-assistant-chats",
    JSON.stringify({
      v: 1,
      activeId: "legacy",
      chats: [
        {
          id: "legacy",
          title: "Legacy",
          createdAt: 1,
          updatedAt: 1,
          messages: [
            { id: "u", role: "user", parts: [{ type: "text", text: "Asia?" }] },
            { id: "a", role: "assistant", parts: legacyParts },
          ],
        },
      ],
    })
  );
  const history = await import("@/lib/ai/chat-history");
  const restored = history.getChatHistorySnapshot().chats[0];
  const restoredTypes = restored?.messages[1]?.parts.map((p) => p.type) ?? [];
  check(
    "restored chat drops source-document parts, keeps text and web sources",
    restoredTypes.join(",") === "text,source-url",
    restoredTypes
  );
  history.saveChat("new", [
    { id: "u2", role: "user", parts: [{ type: "text", text: "Africa?" }] },
    { id: "a2", role: "assistant", parts: legacyParts },
  ] as never);
  const saved = JSON.parse(store.get("girai-assistant-chats") ?? "{}");
  const savedTypes = saved.chats
    ?.find((c: { id: string }) => c.id === "new")
    ?.messages[1]?.parts.map((p: { type: string }) => p.type);
  check(
    "saved chat drops source-document parts",
    savedTypes?.join(",") === "text,source-url",
    savedTypes
  );

  const { toPreviewText } = await import("@/lib/ai/issue-report");
  const preview = toPreviewText(
    "[tools: file_search]\nCoverage grew (Africa_Regional_Brief.pdf).\n\n**Sources**\n- GIRAI Africa Regional Brief\n- [Africa](/regions/africa)"
  );
  check(
    "issue-report preview drops PDF and brief citations",
    !/\.pdf|Regional Brief/i.test(preview) && preview.includes("Africa"),
    preview
  );
}

/* ========================================================================== */
/* (b) Internal links resolve to real routes                                  */
/* ========================================================================== */

function appRouteExists(...segments: string[]): boolean {
  return existsSync(path.join(ROOT, "src/app", ...segments, "page.tsx"));
}

function checkRouteTable() {
  section("Route table vs src/app");

  // Every route family resolveSitePath accepts has a page in src/app.
  const families: Array<[string, string[]]> = [
    ["/", []],
    ["/about", ["about"]],
    ["/countries", ["countries"]],
    ["/countries/NGA", ["countries", "[iso3]"]],
    ["/regions", ["regions"]],
    ["/regions/africa", ["regions", "[slug]"]],
    ["/indicators", ["indicators"]],
    ["/indicators/gender-equality", ["indicators", "[slug]"]],
    ["/dimensions/trust-safety", ["dimensions", "[slug]"]],
    ["/methodology", ["methodology"]],
    ["/evidence", ["evidence"]],
    ["/takeaways", ["takeaways"]],
    ["/updates", ["updates"]],
    ["/download/methodology", ["download", "methodology"]],
    ["/download/report/2026", ["download", "[assetType]", "[year]"]],
  ];
  for (const [href, segs] of families) {
    check(`route ${href} accepted`, resolveSitePath(href) === href);
    check(`route ${href} has src/app/${segs.join("/")}/page.tsx`, appRouteExists(...segs));
  }

  // Region slugs listed client-side match the data.
  const dataSlugs = getRegions().map(regionToSlug).sort();
  check(
    "REGION_SLUGS matches regionToSlug(getRegions())",
    JSON.stringify([...REGION_SLUGS].sort()) === JSON.stringify(dataSlugs),
    { listed: REGION_SLUGS, data: dataSlugs }
  );

  // generateStaticParams equivalents all resolve unchanged.
  for (const c of getAllCountries()) {
    check(`country ${c.iso3}`, resolveSitePath(`/countries/${c.iso3}`) === `/countries/${c.iso3}`);
  }
  for (const d of DIMENSIONS) {
    check(`dimension ${d.slug}`, resolveSitePath(`/dimensions/${d.slug}`) === `/dimensions/${d.slug}`);
  }
  for (const i of INDICATORS) {
    check(`indicator ${i.slug}`, resolveSitePath(`/indicators/${i.slug}`) === `/indicators/${i.slug}`);
  }
  for (const t of CITATION_DOWNLOAD_TARGETS) {
    const p = getCitationDownloadPath(t.assetType, t.edition);
    check(`download ${p}`, resolveSitePath(p) === p);
  }
  check("download methodology (no year)", resolveSitePath("/download/methodology") === "/download/methodology");

  check(
    "evidence explorer filters kept",
    resolveSitePath("/evidence?country=NGA&indicator=gender-equality") ===
      "/evidence?country=NGA&indicator=gender-equality"
  );
  check(
    "evidence explorer drops unknown ?id=",
    resolveSitePath("/evidence?id=NGA-1:framework:1&country=NGA") === "/evidence?country=NGA"
  );

  // Deliberately rejected.
  for (const bad of [
    "/indicators/Gender-Equality",
    "/dimensions/not-a-dimension",
    "/download/report/2025",
    "/download/dataset/2026",
    "/download/data",
    "/evidence/NGA-1:framework:1",
    "/updates/some-post",
    "/countries/NG",
    "/studio",
    "/api/chat",
    "/downloads/GIRAI_2026_dataset.xlsx",
  ]) {
    check(`rejects ${bad}`, resolveSitePath(bad) === null, resolveSitePath(bad));
  }

  // Every PDF actually served from public/downloads is rewritten to a real
  // download page (never linked directly).
  const pdfs = readdirSync(path.join(ROOT, "public/downloads")).filter((f) =>
    f.toLowerCase().endsWith(".pdf")
  );
  for (const f of pdfs) {
    const d = classifyHref(`/downloads/${f}`);
    check(
      `public/downloads/${f} → download page`,
      d.action === "rewrite" && resolveSitePath(d.href) === d.href,
      d
    );
  }
}

type Collected = { tool: string; href: string; via: string };

function collect(tool: string, output: unknown, withCards: boolean): Collected[] {
  const out: Collected[] = [];
  const result = output as { data?: unknown; sources?: GiraiSource[] };
  for (const s of result.sources ?? []) {
    out.push({ tool, href: s.href, via: `source:${s.kind}` });
  }
  const regions = new Set(getRegions());
  const walk = (value: unknown, key: string) => {
    if (Array.isArray(value)) return value.forEach((v) => walk(v, key));
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) walk(v, k);
      return;
    }
    if (typeof value !== "string") return;
    if (key === "href" || key === "url" || key === "link") {
      out.push({ tool, href: value, via: `data.${key}` });
    }
    if (!withCards) return;
    // Links the result cards build from these fields.
    if (key === "iso3" || key === "countryIso3") {
      out.push({ tool, href: `/countries/${value}`, via: `card.${key}` });
    } else if (key === "indicatorSlug") {
      out.push({ tool, href: `/indicators/${value}`, via: `card.${key}` });
    } else if (key === "region" && regions.has(value)) {
      out.push({ tool, href: `/regions/${regionToSlug(value)}`, via: "card.region" });
    }
  };
  walk(result.data, "");
  return out;
}

async function run(
  name: string,
  t: { inputSchema: unknown; execute?: unknown },
  input: Record<string, unknown>
): Promise<unknown> {
  const schema = t.inputSchema as { parse: (v: unknown) => unknown };
  const execute = t.execute as (i: unknown, o: unknown) => Promise<unknown>;
  try {
    return await execute(schema.parse(input), { toolCallId: "verify", messages: [] });
  } catch (error) {
    failures.push(`${name}(${JSON.stringify(input)}) threw: ${String(error)}`);
    return { data: null, sources: [] };
  }
}

async function checkToolLinks() {
  section("Tool outputs");
  const countries = getAllCountries();
  const isoSet = new Set(countries.map((c) => c.iso3));
  const links: Collected[] = [];
  const add = async (
    name: string,
    t: { inputSchema: unknown; execute?: unknown },
    input: Record<string, unknown>,
    withCards: boolean
  ) => links.push(...collect(name, await run(name, t, input), withCards));

  for (const c of countries) {
    await add("lookup_country", lookupCountryTool, { query: c.iso3 }, false);
    await add("get_edition_comparison", getEditionComparisonTool, { query: c.iso3 }, true);
    await add("search_evidence", searchEvidenceTool, { countryIso3: c.iso3, limit: 30 }, true);
  }
  for (const i of INDICATORS) {
    await add("lookup_indicator", lookupIndicatorTool, { query: i.slug }, false);
    await add("get_leaderboard", getLeaderboardTool, { metric: "indicator", metricSlug: i.slug }, true);
    await add("search_evidence", searchEvidenceTool, { indicatorSlug: i.slug, limit: 30 }, true);
  }
  for (const d of DIMENSIONS) {
    await add("get_leaderboard", getLeaderboardTool, { metric: "dimension", metricSlug: d.slug }, true);
    await add("compare_countries", compareCountriesTool, { iso3s: ["NOR", "NGA"], focusDimension: d.slug }, true);
  }
  await add("get_leaderboard", getLeaderboardTool, { metric: "girai", limit: 50 }, true);
  await add("get_leaderboard", getLeaderboardTool, { metric: "girai", limit: 50, order: "bottom" }, true);
  await add("compare_countries", compareCountriesTool, { iso3s: ["USA", "CHN", "IND", "BRA"] }, true);
  await add("compare_countries", compareCountriesTool, { iso3s: ["DEU", "KEN"], focusIndicator: "gender-equality" }, true);
  await add("search_countries", searchCountriesTool, { limit: 50 }, true);
  await add("get_region_summary", getRegionSummaryTool, { region: "Africa", includeAllRegions: true }, true);
  for (const region of getRegions()) {
    await add("get_region_summary", getRegionSummaryTool, { region }, true);
    await add("search_countries", searchCountriesTool, { region, limit: 50 }, true);
    await add("get_averages", getAveragesTool, { scope: "region", name: region }, false);
  }
  for (const { subregion } of getSubregions()) {
    await add("get_subregion_summary", getSubregionSummaryTool, { subregion }, false);
  }
  await add("get_subregion_summary", getSubregionSummaryTool, { includeAllSubregions: true }, false);
  await add("get_averages", getAveragesTool, { scope: "global" }, false);
  await add("get_averages", getAveragesTool, { scope: "group", name: "LATAM" }, false);
  for (const metric of [
    "binding-share",
    "framework-coverage",
    "implementation",
    "cso-activity",
    "government-misuse",
    "national-ai-policy",
    "edition-change",
  ]) {
    for (const groupBy of ["none", "region", "country"]) {
      await add("get_evidence_statistics", getEvidenceStatisticsTool, { metric, groupBy }, false);
    }
  }

  const bad = new Map<string, Collected>();
  let internal = 0;
  let external = 0;
  for (const l of links) {
    if (l.href.startsWith("/")) {
      internal++;
      const resolved = resolveSitePath(l.href);
      const iso = /^\/countries\/([^/?#]+)/.exec(l.href)?.[1];
      const ok = resolved === l.href && (!iso || isoSet.has(iso));
      if (!ok) bad.set(`${l.tool} ${l.via} ${l.href}`, l);
    } else {
      external++;
      const d = classifyHref(l.href);
      const ok = /^https?:\/\//i.test(l.href) && d.action === "keep";
      if (!ok) bad.set(`${l.tool} ${l.via} ${l.href}`, l);
    }
  }
  console.log(
    `   ${links.length} links from tool runs (${internal} internal, ${external} external)`
  );
  for (const l of links) {
    if (/^\/(?:regions|dimensions)\//.test(l.href)) {
      emittedRegionDimensionLinks.push({ href: l.href, via: `${l.tool} ${l.via}` });
    }
  }
  check(
    "every tool-produced link is a valid route or kept external URL",
    bad.size === 0,
    Array.from(bad.keys()).slice(0, 20)
  );

  // Every evidence link in the dataset survives the PDF filter.
  const evidenceLinks = getAllEvidenceItems()
    .map((it) => it.link ?? it.drive ?? null)
    .filter((l): l is string => Boolean(l));
  const dropped = evidenceLinks.filter((l) => classifyHref(l).action !== "keep");
  console.log(
    `   ${evidenceLinks.length} evidence links (${evidenceLinks.filter((l) => /\.pdf(?:$|[?#])/i.test(l)).length} PDFs) checked`
  );
  check("no evidence link is altered by the PDF filter", dropped.length === 0, dropped.slice(0, 10));
}

function checkInstructions() {
  section("Instruction links");
  const text = buildGiraiInstructions();
  const placeholders: Record<string, string> = {
    "{ISO3}": "NGA",
    "{region slug}": "africa",
    "{dimension slug}": "trust-safety",
    "{slug}": "gender-equality",
  };
  // Mentioned only to forbid them.
  const forbidden = new Set(["/subregions", "/downloads/", "/evidence/{id}", "/evidence?id=…"]);
  const found = new Set<string>();
  for (const m of text.matchAll(/\]\((\/[^)\s]*)\)/g)) found.add(m[1]);
  for (const m of text.matchAll(/(?<=[\s(`])\/[a-z][\w\-/{}?=&.…A-Z]*(?: slug\})?/g)) {
    found.add(m[0].replace(/[.,;:]+$/, ""));
  }
  let count = 0;
  for (const raw of found) {
    if (forbidden.has(raw)) {
      const sample = raw.replace("{id}", "NGA-1:framework:1");
      const resolved = resolveSitePath(sample);
      check(
        `instructions: forbidden ${raw} is not linkable`,
        resolved === null || !/[?&]id=/.test(resolved),
        resolved
      );
      continue;
    }
    let href = raw;
    for (const [k, v] of Object.entries(placeholders)) href = href.split(k).join(v);
    count++;
    check(`instructions: ${raw}`, resolveSitePath(href) === href, resolveSitePath(href));
  }
  console.log(`   ${count} distinct linkable paths in the instructions checked`);
  for (const d of DIMENSIONS) {
    check(`instructions list /dimensions/${d.slug}`, text.includes(`/dimensions/${d.slug}`));
  }
  for (const r of REGION_SLUGS) {
    check(`instructions list /regions/${r}`, text.includes(`/regions/${r}`));
  }
  for (const m of text.matchAll(/\/(?:regions|dimensions)\/[a-z0-9-]+/g)) {
    emittedRegionDimensionLinks.push({ href: m[0], via: "instructions" });
  }
  check(
    "instructions forbid citing PDF files / regional briefs",
    /Never cite a file/.test(text) && /regional brief/i.test(text)
  );
}


/* ========================================================================== */
/* (c) Region and dimension links vs the real pages                           */
/* ========================================================================== */

// Region / dimension hrefs that tools and instructions hand the model.
const emittedRegionDimensionLinks: Array<{ href: string; via: string }> = [];

type Pages = { regions: Set<string>; dimensions: Set<string> };

/**
 * The slugs the region and dimension pages prerender, from their own
 * generateStaticParams. The pages import Sanity (server-only, env) at module
 * load, which generateStaticParams does not use, so both are stubbed.
 */
async function loadPages(): Promise<Pages> {
  const m = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown };
  const load = m._load;
  m._load = (req, ...rest) => (req === "server-only" ? {} : load(req, ...rest));
  process.env.NEXT_PUBLIC_SANITY_PROJECT_ID ??= "verify";
  process.env.NEXT_PUBLIC_SANITY_DATASET ??= "verify";
  // checkChatHistory's window stub would make Next's modules think they are
  // in a browser.
  const g = globalThis as { window?: unknown };
  const win = g.window;
  delete g.window;
  try {
    const regionPage = await import("@/app/regions/[slug]/page");
    const dimensionPage = await import("@/app/dimensions/[slug]/page");
    const slugs = async (fn: () => unknown) =>
      new Set(((await fn()) as Array<{ slug: string }>).map((p) => p.slug));
    return {
      regions: await slugs(regionPage.generateStaticParams),
      dimensions: await slugs(dimensionPage.generateStaticParams),
    };
  } finally {
    m._load = load;
    g.window = win;
  }
}

/** True when href is root-relative and lands on a prerendered page (or /regions). */
function isRealPage(href: string, pages: Pages): boolean {
  const pathname = href.split(/[?#]/)[0];
  if (pathname === "/regions") return appRouteExists("regions");
  const m = /^\/(regions|dimensions)\/([^/]+)$/.exec(pathname);
  if (!m) return false;
  return (m[1] === "regions" ? pages.regions : pages.dimensions).has(m[2]);
}

/** The hrefs the model has been seen to write for one site path. */
function writtenForms(sitePath: string): string[] {
  const [, section, slug] = sitePath.split("/");
  return [
    sitePath,
    `${sitePath}/`,
    `/${section}/${slug.toUpperCase()}`,
    `/${section.replace(/s$/, "")}/${slug}`,
    `.${sitePath}`,
    `..${sitePath}`,
    `../..${sitePath}`,
    `https://www.global-index.ai${sitePath}`,
    `https://global-index.ai${sitePath}`,
    `http://www.global-index.ai${sitePath}`,
    `www.global-index.ai${sitePath}`,
    `//www.global-index.ai${sitePath}`,
    `https://girai.global${sitePath}`,
    `https://www.globalcenter.ai${sitePath}`,
    `https://globalcenter.ai${sitePath}?ref=assistant`,
  ];
}

const pathOnly = (href: string) => href.split(/[?#]/)[0];

/**
 * Checks one written href through every place an assistant link is shown:
 * the markdown sanitizer + link renderer (classifyHref), the web Sources
 * drawer (toDisplayableSourceUrl) and the tool Sources footer
 * (filterDisplayableSources). Each must render `expected` root-relative.
 */
function checkRendered(written: string, expected: string, pages: Pages, kind: GiraiSource["kind"]) {
  const label = "Label";
  const decision = classifyHref(written);
  const rendered = decision.action === "unlink" ? null : decision.href;
  check(
    `renderer: ${written} → ${expected}`,
    rendered !== null && pathOnly(rendered) === expected && isRealPage(rendered, pages),
    decision
  );
  const prose = md(`- [${label}](${written})`);
  const proseHref = /\]\(([^)]*)\)/.exec(prose)?.[1] ?? null;
  check(
    `sanitizer: ${written} → ${expected}`,
    proseHref !== null && pathOnly(proseHref) === expected && isRealPage(proseHref, pages),
    prose
  );
  const footer = filterDisplayableSources([{ label, href: written, kind }]);
  check(
    `sources footer: ${written} → ${expected}`,
    footer.length === 1 &&
      pathOnly(footer[0].href) === expected &&
      !footer[0].external &&
      isRealPage(footer[0].href, pages),
    footer
  );
  if (/^https?:\/\//.test(written)) {
    const drawer = toDisplayableSourceUrl(written, label);
    check(
      `sources drawer: ${written} → ${expected}`,
      drawer !== null && pathOnly(drawer.href) === expected && isRealPage(drawer.href, pages),
      drawer
    );
  }
}

async function checkRegionDimensionLinks() {
  section("Region and dimension links vs the pages' generateStaticParams");
  const pages = await loadPages();
  check("region page prerenders every region", pages.regions.size === getRegions().length, [...pages.regions]);
  check("dimension page prerenders every dimension", pages.dimensions.size === DIMENSIONS.length, [...pages.dimensions]);
  check(
    "REGION_SLUGS (client list) matches the region page's static params",
    JSON.stringify([...REGION_SLUGS].sort()) === JSON.stringify([...pages.regions].sort()),
    { listed: REGION_SLUGS, pages: [...pages.regions] }
  );
  const before = passed + failures.length;

  // Every region and dimension page, in every written form.
  for (const slug of pages.regions) {
    for (const w of writtenForms(`/regions/${slug}`)) checkRendered(w, `/regions/${slug}`, pages, "region");
  }
  for (const slug of pages.dimensions) {
    for (const w of writtenForms(`/dimensions/${slug}`)) checkRendered(w, `/dimensions/${slug}`, pages, "dimension");
  }

  // By name: region names, dimension names and taxonomy aliases.
  for (const region of getRegions()) {
    checkRendered(`/regions/${encodeURIComponent(region)}`, `/regions/${regionToSlug(region)}`, pages, "region");
  }
  for (const d of DIMENSIONS) {
    for (const name of [d.name, ...d.aliases]) {
      const slugged = name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      checkRendered(`/dimensions/${slugged}`, `/dimensions/${d.slug}`, pages, "dimension");
      checkRendered(`https://www.global-index.ai/dimensions/${slugged}`, `/dimensions/${d.slug}`, pages, "dimension");
    }
  }

  // Regions named without a page of their own link the closest real page:
  // a subregion its parent region, anything else the regions overview.
  for (const { region, subregion } of getSubregions()) {
    const expected = `/regions/${regionToSlug(region)}`;
    checkRendered(`/regions/${regionToSlug(subregion)}`, expected, pages, "region");
    checkRendered(`/subregions/${regionToSlug(subregion)}`, expected, pages, "region");
  }
  for (const w of [
    "/regions/latin-america",
    "/regions/latam",
    "/regions/latin-america-and-the-caribbean",
    "https://www.global-index.ai/regions/latin-america",
    "/regions/mena",
    "/regions/global-south",
  ]) {
    checkRendered(w, "/regions", pages, "region");
  }
  check(
    "an unknown dimension is unlinked, not sent to a 404",
    classifyHref("/dimensions/not-a-dimension").action === "unlink" &&
      classifyHref("https://www.global-index.ai/dimensions/not-a-dimension").action === "unlink"
  );
  check(
    "other globalcenter.ai pages stay external",
    classifyHref("https://www.globalcenter.ai/news").action === "keep"
  );

  // The reported answer ("how does latin america rank in the GIRAI?"): the
  // four Sources entries that 404ed, in each form the model may have used.
  const reported: Array<[string, string]> = [
    ["Regions – South and Central America", "/regions/south-and-central-america"],
    ["Regions – Caribbean", "/regions/caribbean"],
    ["Dimensions – AI Use in Public Service", "/dimensions/ai-use-public-service"],
    ["Dimensions – Trust and Safety", "/dimensions/trust-safety"],
  ];
  for (const form of [0, 4, 5, 7, 12, 13]) {
    const lines = reported.map(([label, p]) => `- [${label}](${writtenForms(p)[form]})`);
    const out = md(["Latin America sits slightly below the global average.", "", "**Sources**", "", ...lines].join("\n"));
    check(
      `reported LATAM Sources (${writtenForms("/regions/x")[form]}) all link real pages`,
      reported.every(([label, p]) => out.includes(`[${label}](${p})`)),
      out
    );
  }

  // The tool behind that answer hands the model these pages, so it does not
  // have to write the links itself.
  const latam = (await run("get_averages", getAveragesTool, { scope: "group", name: "LATAM" })) as {
    data: { vsGlobal?: { strongestVsGlobal?: { slug: string }; weakestVsGlobal?: { slug: string } } };
    sources: GiraiSource[];
  };
  const latamHrefs = latam.sources.map((s) => s.href);
  const vs = latam.data.vsGlobal;
  check(
    "get_averages LATAM cites both regions and its strongest/weakest dimensions",
    [
      "/regions/south-and-central-america",
      "/regions/caribbean",
      `/dimensions/${vs?.strongestVsGlobal?.slug}`,
      `/dimensions/${vs?.weakestVsGlobal?.slug}`,
    ].every((h) => latamHrefs.includes(h)),
    latamHrefs
  );
  emittedRegionDimensionLinks.push(...latamHrefs.map((href) => ({ href, via: "get_averages LATAM" })));

  // Every region / dimension link a tool or the instructions hand the model
  // is a prerendered page as written.
  const dead = emittedRegionDimensionLinks.filter((l) => l.href !== pathOnly(l.href) || !isRealPage(l.href, pages));
  check(
    `every emitted region/dimension link is a prerendered page (${emittedRegionDimensionLinks.length} checked)`,
    emittedRegionDimensionLinks.length > 0 && dead.length === 0,
    dead.slice(0, 20)
  );
  console.log(`   ${passed + failures.length - before} region/dimension link checks`);
}

async function main() {
  await checkChatHistory();
  checkRouteTable();
  await checkToolLinks();
  checkInstructions();
  await checkRegionDimensionLinks();

  console.log(`\n${passed} checks passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
}

void main();
