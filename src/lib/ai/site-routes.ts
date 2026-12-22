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

/**
 * Region pages for names that have no page of their own: GIRAI subregions
 * (from getSubregions(), parent region's slug) and common names for a region.
 * Anything else under /regions/ — "latin-america", which spans two regions,
 * included — goes to the /regions overview. scripts/verify-assistant-links.ts
 * checks this against the data.
 */
export const REGION_ALIASES: Record<string, (typeof REGION_SLUGS)[number]> = {
  // Subregions.
  "north-africa": "africa",
  "west-africa": "africa",
  "east-africa": "africa",
  "central-africa": "africa",
  "south-africa": "africa",
  "east-asia": "asia-and-oceania",
  "south-east-asia": "asia-and-oceania",
  "south-west-asia": "asia-and-oceania",
  "northwest-asia": "asia-and-oceania",
  "oceania-pacific": "asia-and-oceania",
  "north-europe": "europe",
  "western-europe": "europe",
  "central-europe": "europe",
  "eastern-europe": "europe",
  "balkans-south-east-europe": "europe",
  "south-america": "south-and-central-america",
  "central-america": "south-and-central-america",
  // Common names.
  "southern-africa": "africa",
  "sub-saharan-africa": "africa",
  asia: "asia-and-oceania",
  oceania: "asia-and-oceania",
  "asia-oceania": "asia-and-oceania",
  "asia-pacific": "asia-and-oceania",
  "south-asia": "asia-and-oceania",
  "southeast-asia": "asia-and-oceania",
  "northern-europe": "europe",
  "north-america": "northern-america",
  "south-central-america": "south-and-central-america",
};

/**
 * Hosts serving this site. A link to one is a site link, so it is checked like
 * a site path and rendered root-relative.
 */
const SITE_HOSTS = ["global-index.ai", "girai.global"];
/**
 * Other GIRAI / GCG hosts. They do not serve the site's routes, so a
 * /regions/… or /dimensions/… path written on one (the model's
 * "https://www.globalcenter.ai/regions/caribbean") means the site page.
 */
const OTHER_GIRAI_HOSTS = ["globalcenter.ai", "global.responsible.ai"];
// First path segment of a site link written without a leading slash or on
// the wrong host. Singular forms are accepted as typos of the plural.
const SECTION_ALIASES: Record<string, string> = {
  countries: "countries",
  country: "countries",
  regions: "regions",
  region: "regions",
  subregions: "regions",
  subregion: "regions",
  dimensions: "dimensions",
  dimension: "dimensions",
  indicators: "indicators",
  indicator: "indicators",
};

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

const INDICATOR_SLUGS = new Set(INDICATORS.map((i) => i.slug));
const REGION_SLUG_SET = new Set<string>(REGION_SLUGS);
const ISO3 = /^[A-Za-z]{3}$/;

/** Same rule as regionToSlug in @/lib/regions; "&" reads as "and". */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// A dimension by slug, name or taxonomy alias ("trust-and-safety",
// "ai-use-in-public-service", "use-of-ai-in-public-sector-delivery").
const DIMENSION_BY_NAME = new Map<string, string>();
for (const d of DIMENSIONS) {
  for (const name of [d.slug, d.name, ...d.aliases]) {
    DIMENSION_BY_NAME.set(slugify(name), d.slug);
  }
}

/** The region page for a /regions/{param}: exact, by name, by alias, else the overview. */
function regionPath(param: string): string {
  const full = slugify(param);
  for (const slug of [full, full.replace(/-(?:sub)?region$/, "")]) {
    if (REGION_SLUG_SET.has(slug)) return `/regions/${slug}`;
    if (REGION_ALIASES[slug]) return `/regions/${REGION_ALIASES[slug]}`;
  }
  return "/regions";
}

/**
 * The site-relative form of an href that points at this site without being
 * written root-relative, or null when it is not a site link:
 * - `./regions/caribbean`, `../regions/caribbean`, `regions/caribbean`;
 * - `https://www.global-index.ai/regions/caribbean`, or the same without a
 *   scheme;
 * - a site section on another GIRAI host,
 *   `https://www.globalcenter.ai/dimensions/trust-safety`.
 * Left as written, these resolve against the wrong page or host and 404.
 */
export function toSitePath(href: string): string | null {
  const raw = href.trim();
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;

  const dotRelative = /^(?:\.{1,2}\/)+(.*)$/.exec(raw);
  if (dotRelative) return `/${dotRelative[1]}`;
  const firstSegment = /^([a-z]+)(?:[/?#]|$)/i.exec(raw)?.[1];
  if (firstSegment && SECTION_ALIASES[firstSegment.toLowerCase()]) {
    return `/${raw}`;
  }

  let url: URL;
  try {
    url = new URL(
      raw.startsWith("//")
        ? `https:${raw}`
        : /^[a-z][a-z0-9+.-]*:/i.test(raw)
          ? raw
          : `https://${raw}`
    );
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  const onHost = (hosts: string[]) =>
    hosts.some((h) => host === h || host.endsWith(`.${h}`));
  const path = url.pathname + url.search + url.hash;
  if (onHost(SITE_HOSTS)) return path;
  const section = url.pathname.split("/")[1]?.toLowerCase() ?? "";
  if (onHost(OTHER_GIRAI_HOSTS) && SECTION_ALIASES[section]) return path;
  return null;
}

/**
 * Returns the canonical form of a site-relative href (e.g. `/countries/nga` →
 * `/countries/NGA`), or null when it does not resolve to a page the assistant
 * may link. Query strings and fragments are kept.
 *
 * Regions and dimensions are also matched by name (`/dimensions/trust-and-safety`
 * → `/dimensions/trust-safety`). A region without a page of its own goes to its
 * parent region (`/regions/south-america`) or to the `/regions` overview
 * (`/regions/latin-america`), never to a 404. Hrefs not written root-relative
 * go through {@link toSitePath} first.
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
  if (segments.length === 2 && segments[1]) {
    const [rawSection, param] = segments;
    const section =
      SECTION_ALIASES[rawSection.toLowerCase()] ?? rawSection.toLowerCase();
    switch (section) {
      case "countries":
        return ISO3.test(param)
          ? `/countries/${param.toUpperCase()}${suffix}`
          : null;
      case "regions": {
        // Every /regions/{x} names a region, so it always lands on a real
        // page; the overview gets no query or fragment meant for a region.
        const region = regionPath(param);
        return region === "/regions" ? region : region + suffix;
      }
      case "dimensions": {
        const slug = DIMENSION_BY_NAME.get(slugify(param));
        return slug ? `/dimensions/${slug}${suffix}` : null;
      }
      case "indicators":
        return INDICATOR_SLUGS.has(param) ? `/indicators/${param}${suffix}` : null;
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
