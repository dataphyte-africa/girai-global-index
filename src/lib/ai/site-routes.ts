import { DIMENSIONS, INDICATORS } from "@/data/2026/taxonomy";
import { parseDownloadRoute } from "@/lib/data-download/citation-links";

/**
 * The site paths the assistant may link to, checked against the real routes in
 * src/app. Client-safe (no dataset import), so the chat renderer can use it to
 * keep a model-written link from 404ing.
 *
 * Region slugs are `regionToSlug(getRegions())`; they are listed here rather
 * than derived so this module does not pull the rankings JSON into the client
 * bundle. scripts/verify-assistant-links.ts fails if the two drift.
 */
export const REGION_SLUGS = [
  "africa",
  "asia-and-oceania",
  "caribbean",
  "europe",
  "middle-east",
  "northern-america",
  "south-and-central-america",
] as const;

const STATIC_PATHS = new Set([
  "/",
  "/about",
  "/countries",
  "/regions",
  "/indicators",
  "/methodology",
  "/evidence",
  "/takeaways",
  "/updates",
  "/download/methodology",
]);

// Filters the evidence explorer reads (ADR 0007); anything else is dropped,
// e.g. a made-up `?id=`.
const EVIDENCE_FILTERS = new Set([
  "country",
  "region",
  "dimension",
  "pillar",
  "indicator",
  "kind",
  "type",
  "q",
]);

const DIMENSION_SLUGS = new Set<string>(DIMENSIONS.map((d) => d.slug));
const INDICATOR_SLUGS = new Set(INDICATORS.map((i) => i.slug));
const REGION_SLUG_SET = new Set<string>(REGION_SLUGS);
const ISO3 = /^[A-Za-z]{3}$/;

/**
 * Returns the canonical form of a site-relative href (e.g. `/countries/nga` →
 * `/countries/NGA`), or null when it does not resolve to a page the assistant
 * may link. Query strings and fragments are kept.
 *
 * Deliberately not linkable, although the routes exist:
 * - `/evidence/{itemId}` is the researcher validation surface from ADR 0007
 *   (raw source row, validation panel). Nothing in the public UI links to it,
 *   and the assistant cites an evidence item through its official source URL.
 * - `/updates/{slug}` slugs come from the CMS, which no assistant tool reads,
 *   so any such link would be invented.
 * - `/studio`, `/api/*`.
 */
export function resolveSitePath(href: string): string | null {
  const match = /^(\/[^?#]*)([?#].*)?$/.exec(href.trim());
  if (!match) return null;
  let path = match[1];
  const suffix = match[2] ?? "";
  if (path.length > 1) path = path.replace(/\/+$/, "");

  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (decoded === "/evidence") return decoded + evidenceQuery(suffix);
  if (STATIC_PATHS.has(decoded)) return decoded + suffix;

  const segments = decoded.split("/").slice(1);
  if (segments.length === 2) {
    const [section, param] = segments;
    switch (section) {
      case "countries":
        return ISO3.test(param)
          ? `/countries/${param.toUpperCase()}${suffix}`
          : null;
      case "regions":
        return REGION_SLUG_SET.has(param.toLowerCase())
          ? `/regions/${param.toLowerCase()}${suffix}`
          : null;
      case "dimensions":
        return DIMENSION_SLUGS.has(param) ? decoded + suffix : null;
      case "indicators":
        return INDICATOR_SLUGS.has(param) ? decoded + suffix : null;
    }
    return null;
  }

  if (segments.length === 3 && segments[0] === "download") {
    return parseDownloadRoute(segments[1], segments[2]) ? decoded + suffix : null;
  }

  return null;
}

function evidenceQuery(suffix: string): string {
  const hashAt = suffix.indexOf("#");
  const hash = hashAt === -1 ? "" : suffix.slice(hashAt);
  const query = (hashAt === -1 ? suffix : suffix.slice(0, hashAt)).replace(/^\?/, "");
  const params = new URLSearchParams(query);
  const unknown = Array.from(params.keys()).filter((k) => !EVIDENCE_FILTERS.has(k));
  if (unknown.length === 0) return suffix;
  for (const key of unknown) params.delete(key);
  const kept = params.toString();
  return (kept ? `?${kept}` : "") + hash;
}
