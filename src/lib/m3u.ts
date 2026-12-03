export interface RawSource {
  url: string;
  userAgent: string;
  referrer: string;
  origin: string;
  licenseKey: string;
  variant: string;
  /** 0 = gateway resmi, 1 = playlist M3U. */
  priority?: number;
  drmType?: string;
  licenseUrl?: string;
  licenseHeaders?: Record<string, string>;
  extraHeaders?: Record<string, string>;
}

export interface RawEntry {
  name: string;
  tvgId: string;
  logo: string;
  group: string;
  sources: RawSource[];
}

const HTTP_URL = /^https?:\/\//i;

/**
 * Membersihkan nama channel dari suffix penyedia, mis.
 * "RCTI (Vision+)" -> "RCTI", "Cineedge (RCTI+)" -> "Cineedge".
 */
function cleanName(name: string): string {
  return name
    .replace(/\s*\([^()]*\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function variantOf(name: string): string {
  const match = name.match(/\(([^()]*)\)\s*$/);
  return match ? match[1].trim() : "";
}

function parseAttrs(input: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input))) {
    attrs[match[1].toLowerCase()] = match[2];
  }
  return attrs;
}

/**
 * Parser M3U yang toleran terhadap playlist IPTV "berantakan":
 * - atribut tvg-id / tvg-logo / group-title
 * - header per-channel (#EXTVLCOPT / #KODIPROP), termasuk license_key DRM
 * - beberapa URL fallback dalam satu blok #EXTINF
 * - baris EXTINF yang kehilangan tanda "#"
 */
export function parseM3U(text: string): RawEntry[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const entries: RawEntry[] = [];
  let current: RawEntry | null = null;
  let currentVariant = "";
  let headers: Record<string, string> = {};
  let extraHeaders: Record<string, string> = {};
  let licenseType = "";

  const startEntry = (line: string): RawEntry | null => {
    const body = line.replace(/^#?EXTINF:\s*/i, "");
    const comma = body.lastIndexOf(",");
    const attrPart = comma >= 0 ? body.slice(0, comma) : body;
    const rawName = (comma >= 0 ? body.slice(comma + 1) : "").trim();
    if (!rawName) return null;

    const attrs = parseAttrs(attrPart);
    currentVariant = variantOf(rawName);
    const entry: RawEntry = {
      name: cleanName(rawName) || rawName,
      tvgId: attrs["tvg-id"] ?? "",
      logo: attrs["tvg-logo"] ?? "",
      group: (attrs["group-title"] ?? "Lainnya").trim() || "Lainnya",
      sources: [],
    };
    headers = {};
    extraHeaders = {};
    licenseType = "";
    entries.push(entry);
    return entry;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#?EXTINF:/i.test(line)) {
      // "EXTINF" tanpa "#" tetap diterima sebagai awal channel baru.
      const entry = startEntry(line);
      if (entry) current = entry;
      continue;
    }

    if (line.startsWith("#")) {
      if (line.startsWith("#EXTVLCOPT:")) {
        const opt = line.slice("#EXTVLCOPT:".length);
        const eq = opt.indexOf("=");
        if (eq > -1) {
          const key = opt.slice(0, eq).toLowerCase().trim();
          const value = opt.slice(eq + 1).trim();
          if (key === "http-user-agent") headers.userAgent = value;
          else if (key === "http-referrer" || key === "http-referer")
            headers.referrer = value;
          else if (key === "http-origin") headers.origin = value;
        }
      } else if (line.startsWith("#KODIPROP:")) {
        const opt = line.slice("#KODIPROP:".length);
        const eq = opt.indexOf("=");
        if (eq > -1) {
          const key = opt.slice(0, eq).toLowerCase().trim();
          const value = opt.slice(eq + 1).trim();
          if (key === "inputstream.adaptive.stream_headers") {
            for (const pair of value.split("&")) {
              const sep = pair.indexOf("=");
              if (sep < 0) continue;
              const hk = pair.slice(0, sep).toLowerCase().trim();
              const hv = pair.slice(sep + 1).trim();
              if (!hk || !hv) continue;
              if (hk === "user-agent") headers.userAgent = hv;
              else if (hk === "referer" || hk === "referrer")
                headers.referrer = hv;
              else if (hk === "origin") headers.origin = hv;
              else extraHeaders[hk] = hv;
            }
          } else if (key === "inputstream.adaptive.license_key") {
            headers.licenseKey = value;
          } else if (key === "inputstream.adaptive.license_type") {
            licenseType = value;
          }
        }
      }
      continue;
    }

    if (!HTTP_URL.test(line) || !current) continue;

    const exists = current.sources.some((source) => source.url === line);
    if (exists) continue;

    current.sources.push({
      url: line,
      userAgent: headers.userAgent ?? "",
      referrer: headers.referrer ?? "",
      origin: headers.origin ?? "",
      licenseKey: headers.licenseKey ?? "",
      variant: currentVariant,
      priority: 1,
      ...(licenseType ? { drmType: licenseType } : {}),
      ...(Object.keys(extraHeaders).length > 0
        ? { extraHeaders: { ...extraHeaders } }
        : {}),
    });
  }

  return entries.filter((entry) => entry.sources.length > 0);
}
