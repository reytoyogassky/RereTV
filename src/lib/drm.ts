import type { DrmType, SourceDrm } from "./types";

const HEX32 = /^[0-9a-f]{32}$/i;
const HEADER_NAME = /^[a-z0-9][a-z0-9-]*$/i;

/** Header hop-by-hop / berbahaya yang tidak boleh diteruskan lewat token. */
const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
  "proxy-connection",
  "keep-alive",
]);

export function isSafeHeaderName(name: string): boolean {
  return HEADER_NAME.test(name) && !BLOCKED_HEADERS.has(name.toLowerCase());
}

/** Normalisasi nilai DRM dari playlist/gateway menjadi tipe internal. */
export function normalizeDrmType(raw?: string | null): DrmType {
  const value = (raw ?? "").trim().toLowerCase();
  if (!value) return "";
  if (value.includes("clear")) return "clearkey";
  if (value.includes("widevine")) return "widevine";
  if (value.includes("playready")) return "playready";
  if (value.includes("fairplay") || value.includes("fps")) return "fairplay";
  return "";
}

function hexKey(value?: string): string {
  return (value ?? "").trim().replace(/[{}-]/g, "").toLowerCase();
}

/** Bangun peta KID -> KEY untuk ClearKey dari dua field terpisah. */
export function clearKeyRecord(
  keyId?: string,
  key?: string,
): Record<string, string> | undefined {
  const id = hexKey(keyId);
  const value = hexKey(key);
  if (HEX32.test(id) && HEX32.test(value)) return { [id]: value };
  return undefined;
}

/**
 * Parse KODIPROP `inputstream.adaptive.license_key`.
 * - "KID:KEY" (bisa lebih dari satu, dipisah ; atau ,)
 * - "https://license.example/path|Header=Value|Header2=Value"
 */
export function parseLicenseKey(value?: string): {
  clearKeys?: Record<string, string>;
  licenseUrl?: string;
  headers?: Record<string, string>;
} {
  const raw = (value ?? "").trim();
  if (!raw) return {};

  const clearKeys: Record<string, string> = {};
  for (const part of raw.split(/[;,\n]+/)) {
    const match = part.trim().match(/^([0-9a-f]{32}):([0-9a-f]{32})$/i);
    if (match) clearKeys[match[1].toLowerCase()] = match[2].toLowerCase();
  }
  if (Object.keys(clearKeys).length > 0) return { clearKeys };

  const [urlPart, ...rest] = raw.split("|");
  const url = urlPart.trim();
  if (!/^https?:\/\//i.test(url)) return {};

  const headers: Record<string, string> = {};
  for (const item of rest) {
    const eq = item.indexOf("=");
    if (eq < 1) continue;
    const name = item.slice(0, eq).trim();
    const headerValue = item.slice(eq + 1).trim();
    if (isSafeHeaderName(name) && headerValue) headers[name.toLowerCase()] = headerValue;
  }

  return {
    licenseUrl: url,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  };
}

/**
 * Parse pasangan `licenseHeaderKey` + `licenseHeaderValue` dari gateway.
 * Nilai dapat menggabungkan beberapa header dengan "&", contoh:
 *   Referer -> "https://www.rctiplus.com/&Origin=https://www.rctiplus.com"
 *   User-Agent -> "VLC/3.0.20&Dalvik/2.1.0 (...)"
 * Segmen tanpa "Nama=" dianggap lanjutan nilai header pertama.
 */
export function parseHeaderSpec(
  key?: string,
  value?: string,
): Record<string, string> {
  const keyParts = (key ?? "")
    .split("&")
    .map((part) => part.trim())
    .filter(isSafeHeaderName);
  const rawValue = (value ?? "").trim();
  if (keyParts.length === 0 || !rawValue) return {};

  const segments = rawValue.split("&");

  // Format "Referer&Origin" dengan jumlah nilai yang sama.
  if (keyParts.length > 1 && keyParts.length === segments.length) {
    const paired: Record<string, string> = {};
    keyParts.forEach((name, index) => {
      if (segments[index]) paired[name.toLowerCase()] = segments[index].trim();
    });
    return paired;
  }

  const primary = keyParts[0];
  let first = segments.shift() ?? "";
  const headers: Record<string, string> = {};

  for (const segment of segments) {
    const eq = segment.indexOf("=");
    const name = eq > 0 ? segment.slice(0, eq).trim() : "";
    if (eq > 0 && isSafeHeaderName(name)) {
      const headerValue = segment.slice(eq + 1).trim();
      if (headerValue) headers[name.toLowerCase()] = headerValue;
    } else {
      first = first ? `${first}&${segment}` : segment;
    }
  }

  if (first) headers[primary.toLowerCase()] = first;
  return headers;
}

/** Pisahkan peta header mentah menjadi field upstream + header tambahan. */
export function splitUpstreamHeaders(map: Record<string, string>): {
  userAgent?: string;
  referrer?: string;
  origin?: string;
  extra?: Record<string, string>;
} {
  const extra: Record<string, string> = {};
  let userAgent: string | undefined;
  let referrer: string | undefined;
  let origin: string | undefined;

  for (const [rawName, value] of Object.entries(map)) {
    if (!value) continue;
    const name = rawName.toLowerCase();
    if (name === "user-agent") userAgent = value;
    else if (name === "referer" || name === "referrer") referrer = value;
    else if (name === "origin") origin = value;
    else if (isSafeHeaderName(name)) extra[name] = value;
  }

  return {
    ...(userAgent ? { userAgent } : {}),
    ...(referrer ? { referrer } : {}),
    ...(origin ? { origin } : {}),
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
}

/** Gabungkan metadata DRM menjadi satu objek yang aman dipakai internal. */
export function buildSourceDrm(input: {
  drmType?: string;
  licenseKey?: string;
  licenseUrl?: string;
  licenseHeaders?: Record<string, string>;
  keyId?: string;
  key?: string;
}): SourceDrm | undefined {
  const parsedLicense = parseLicenseKey(input.licenseKey);
  const directKeys = clearKeyRecord(input.keyId, input.key);
  const clearKeys = directKeys ?? parsedLicense.clearKeys;

  const declaredType = normalizeDrmType(input.drmType);
  const licenseUrl = (input.licenseUrl ?? parsedLicense.licenseUrl ?? "").trim();

  const type =
    declaredType ||
    (clearKeys ? "clearkey" : licenseUrl ? "widevine" : "");

  if (!type) return undefined;

  const keyId = clearKeys ? Object.keys(clearKeys)[0] : undefined;
  const key = keyId ? clearKeys?.[keyId] : undefined;

  const headers: Record<string, string> = {
    ...(parsedLicense.headers ?? {}),
    ...(input.licenseHeaders ?? {}),
  };
  const safeHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value && isSafeHeaderName(name)) safeHeaders[name.toLowerCase()] = value;
  }

  return {
    type,
    ...(keyId ? { keyId } : {}),
    ...(key ? { key } : {}),
    ...(licenseUrl ? { licenseUrl } : {}),
    ...(Object.keys(safeHeaders).length > 0 ? { headers: safeHeaders } : {}),
  };
}

/** Ambil ClearKey dari metadata DRM internal. */
export function clearKeysOfDrm(drm?: SourceDrm): Record<string, string> | undefined {
  if (drm?.type !== "clearkey") return undefined;
  if (drm.keyId && drm.key) {
    const id = hexKey(drm.keyId);
    const key = hexKey(drm.key);
    if (HEX32.test(id) && HEX32.test(key)) return { [id]: key };
  }
  return undefined;
}
