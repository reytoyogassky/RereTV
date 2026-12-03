import crypto from "node:crypto";
import { isSafeHeaderName } from "./drm";
import type { UpstreamHeaders } from "./types";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const SECRET = process.env.PROXY_SECRET || "faaetv-development-secret-change-me";
const TOKEN_TTL_SECONDS = 8 * 60 * 60;

interface TokenData {
  /** Satu host yang diizinkan (token HLS). */
  h?: string;
  /** Daftar host yang diizinkan (token sesi DASH). */
  hs?: string[];
  /** User agent upstream. */
  ua?: string;
  /** Referer upstream. */
  rf?: string;
  /** Origin upstream. */
  og?: string;
  /** Header tambahan upstream (mis. x-faae-auth). */
  xh?: Record<string, string>;
  /** Unix timestamp kedaluwarsa. */
  exp?: number;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", SECRET).update(payload).digest("base64url");
}

function encodeToken(data: Omit<TokenData, "exp">): string {
  const payload = Buffer.from(
    JSON.stringify({ ...data, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function sanitizeExtraHeaders(
  extra?: Record<string, string>,
): Record<string, string> | undefined {
  if (!extra) return undefined;

  const safe: Record<string, string> = {};
  let count = 0;
  for (const [rawName, rawValue] of Object.entries(extra)) {
    if (count >= 20) break;
    const name = rawName.toLowerCase().trim();
    const value = String(rawValue ?? "").trim();
    if (!value || value.length > 4096) continue;
    if (!isSafeHeaderName(name)) continue;
    safe[name] = value;
    count += 1;
  }

  return count > 0 ? safe : undefined;
}

function headerData(
  headers: UpstreamHeaders,
): Pick<TokenData, "ua" | "rf" | "og" | "xh"> {
  const extra = sanitizeExtraHeaders(headers.extra);
  return {
    ...(headers.userAgent ? { ua: headers.userAgent } : {}),
    ...(headers.referrer ? { rf: headers.referrer } : {}),
    ...(headers.origin ? { og: headers.origin } : {}),
    ...(extra ? { xh: extra } : {}),
  };
}

export function verifyToken(token: string | null): TokenData | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;

  const payload = token.slice(0, dot);
  const received = token.slice(dot + 1);
  const expected = sign(payload);

  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as TokenData;
    if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

export function createHostToken(host: string, headers: UpstreamHeaders): string {
  return encodeToken({ h: host.toLowerCase(), ...headerData(headers) });
}

export function createSessionToken(hosts: string[], headers: UpstreamHeaders): string {
  const unique = [...new Set(hosts.map((host) => host.toLowerCase()).filter(Boolean))].slice(0, 30);
  return encodeToken({ hs: unique, ...headerData(headers) });
}

export function makeProxyUrl(url: string, headers: UpstreamHeaders): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return url;
    const token = createHostToken(parsed.host, headers);
    return `/api/stream?t=${encodeURIComponent(token)}&u=${encodeURIComponent(url)}`;
  } catch {
    return url;
  }
}

export function makeProxyPrefix(hosts: string[], headers: UpstreamHeaders): string {
  const token = createSessionToken(hosts, headers);
  return `/api/stream?t=${encodeURIComponent(token)}&u=`;
}

export function isTokenAllowedForHost(data: TokenData, host: string): boolean {
  const target = host.toLowerCase();
  if (data.h) return data.h === target;
  if (data.hs?.length) return data.hs.includes(target);
  return false;
}

/** Cegah proxy dipakai untuk mengakses jaringan internal. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // IPv6 hanya diterapkan pada literal IPv6 (mengandung ":"). Tanpa penjagaan
  // ini, hostname biasa seperti "fcdn.example.com" ikut terblokir karena
  // diawali "fc"/"fd".
  if (host.includes(":")) {
    if (host === "::1" || host === "::") return true;

    const mapped = host.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (mapped) {
      const [a, b] = [Number(mapped[1]), Number(mapped[2])];
      return isPrivateIpv4(a, b);
    }

    // fc00::/7 (unique-local) dan fe80::/10 (link-local).
    if (/^(fc|fd)[0-9a-f]{0,2}:/.test(host)) return true;
    if (/^fe[89ab][0-9a-f]?:/.test(host)) return true;
    return false;
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;

  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return isPrivateIpv4(a, b);
}

function isPrivateIpv4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

export function upstreamHeadersFromToken(data: TokenData): Headers {
  const headers = new Headers();
  headers.set("user-agent", data.ua || DEFAULT_USER_AGENT);
  headers.set("accept", "*/*");
  headers.set("accept-language", "en-US,en;q=0.9,id;q=0.8");
  if (data.rf) headers.set("referer", data.rf);
  if (data.og) headers.set("origin", data.og);
  if (data.xh) {
    for (const [name, value] of Object.entries(data.xh)) {
      if (isSafeHeaderName(name)) headers.set(name, value);
    }
  }
  return headers;
}
