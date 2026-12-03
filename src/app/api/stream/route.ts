import type { NextRequest } from "next/server";
import {
  isPrivateHost,
  isTokenAllowedForHost,
  makeProxyUrl,
  upstreamHeadersFromToken,
  verifyToken,
} from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type ProxyMethod = "GET" | "HEAD" | "POST";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
  "access-control-allow-headers":
    "range, content-type, if-range, accept, authorization",
  "access-control-expose-headers":
    "content-length, content-range, accept-ranges, content-type",
};

function fail(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function resolveUrl(value: string, base: string): string | null {
  try {
    const url = new URL(value, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Ikuti redirect secara manual agar bisa memblokir redirect ke
 * jaringan internal (SSRF). Redirect lintas host tetap diizinkan
 * karena banyak stream memakai short-link (mis. jmp2.uk).
 */
async function fetchFollowing(
  target: URL,
  headers: Headers,
  init: { method: ProxyMethod; body?: BodyInit },
  depth = 0,
): Promise<Response> {
  const response = await fetch(target, {
    method: init.method,
    ...(init.body ? { body: init.body } : {}),
    headers,
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });

  if (response.status >= 300 && response.status <= 399 && depth < 4) {
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) return response;

    const next = resolveUrl(location, target.href);
    if (!next) throw new Error("Redirect tidak valid");
    const nextUrl = new URL(next);
    if (isPrivateHost(nextUrl.hostname)) throw new Error("Redirect internal diblokir");

    return fetchFollowing(nextUrl, headers, init, depth + 1);
  }

  return response;
}

function rewritePlaylist(
  text: string,
  baseUrl: string,
  headers: Parameters<typeof makeProxyUrl>[1],
): string {
  const proxied = (value: string) => {
    const absolute = resolveUrl(value, baseUrl);
    return absolute ? makeProxyUrl(absolute, headers) : value;
  };

  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith("#")) {
        // Rewrite URI="..." pada EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA, dll.
        return trimmed.replace(/URI="([^"]*)"/gi, (_match, uri: string) => {
          return `URI="${proxied(uri)}"`;
        });
      }

      return proxied(trimmed);
    })
    .join("\n");
}

function copyUpstreamHeaders(upstream: Response): Headers {
  const responseHeaders = new Headers(CORS_HEADERS);
  for (const name of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "etag",
    "last-modified",
  ]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  if (upstream.headers.get("content-encoding")) {
    responseHeaders.delete("content-length");
  }
  responseHeaders.set("cache-control", "no-store");
  return responseHeaders;
}

async function proxy(request: NextRequest, method: ProxyMethod): Promise<Response> {
  const token = verifyToken(request.nextUrl.searchParams.get("t"));
  if (!token) return fail("Token stream tidak valid atau sudah kedaluwarsa.", 403);

  const rawUrl = request.nextUrl.searchParams.get("u");
  if (!rawUrl) return fail("Parameter URL stream tidak ditemukan.", 400);

  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return fail("URL stream tidak valid.", 400);
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return fail("Protokol stream tidak didukung.", 400);
  }
  if (!isTokenAllowedForHost(token, target.host)) {
    return fail("Host stream tidak diizinkan oleh token.", 403);
  }
  if (isPrivateHost(target.hostname)) {
    return fail("Host internal tidak diizinkan.", 403);
  }

  const headers = upstreamHeadersFromToken(token);
  let body: ArrayBuffer | undefined;

  if (method === "POST") {
    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (declaredLength > 2 * 1024 * 1024) {
      return fail("Body lisensi terlalu besar.", 413);
    }

    const contentType = request.headers.get("content-type") || "application/octet-stream";
    headers.set("content-type", contentType);
    const accept = request.headers.get("accept");
    if (accept) headers.set("accept", accept);
    const authorization = request.headers.get("authorization");
    if (authorization) headers.set("authorization", authorization);

    body = await request.arrayBuffer();
  } else {
    const range = request.headers.get("range");
    if (range) headers.set("range", range);
    const ifRange = request.headers.get("if-range");
    if (ifRange) headers.set("if-range", ifRange);
  }

  let upstream: Response;
  try {
    upstream = await fetchFollowing(target, headers, { method, body });
  } catch {
    return fail("Tidak dapat terhubung ke server stream.", 502);
  }

  // Widevine mengirim "service certificate request" 2 byte (0x08 0x04) sebelum
  // challenge lisensi sebenarnya. Gateway Vision+ sesekali membalas 400/5xx
  // untuk request ini; ulangi sekali-dua kali sebelum menyerah.
  if (
    method === "POST" &&
    body &&
    body.byteLength > 0 &&
    body.byteLength <= 2 &&
    new Uint8Array(body)[0] === 0x08
  ) {
    for (let attempt = 0; attempt < 2 && !upstream.ok; attempt += 1) {
      await upstream.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      try {
        upstream = await fetchFollowing(target, headers, { method, body });
      } catch {
        break;
      }
    }
  }

  // Lisensi DRM: teruskan apa adanya, termasuk status error dari server
  // lisensi, agar Shaka bisa menampilkan penyebabnya.
  if (method === "POST") {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: copyUpstreamHeaders(upstream),
    });
  }

  if (method === "HEAD") {
    return new Response(null, {
      status: upstream.status,
      headers: copyUpstreamHeaders(upstream),
    });
  }

  if (!upstream.ok && upstream.status !== 206) {
    return fail(
      `Server stream mengembalikan status ${upstream.status}.`,
      upstream.status === 404 ? 404 : 502,
    );
  }

  const finalUrl = upstream.url || target.href;
  const contentType = (upstream.headers.get("content-type") ?? "").toLowerCase();
  const path = (() => {
    try {
      return new URL(finalUrl).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();

  const isPlaylist = contentType.includes("mpegurl") || path.endsWith(".m3u8");

  if (isPlaylist) {
    const text = await upstream.text();
    if (text.includes("#EXTM3U")) {
      const rewritten = rewritePlaylist(text, finalUrl, {
        userAgent: token.ua,
        referrer: token.rf,
        origin: token.og,
        extra: token.xh,
      });
      return new Response(rewritten, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "content-type": "application/vnd.apple.mpegurl; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    return new Response(text, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "content-type": contentType || "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: copyUpstreamHeaders(upstream),
  });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: NextRequest): Promise<Response> {
  return proxy(request, "GET");
}

export async function HEAD(request: NextRequest): Promise<Response> {
  return proxy(request, "HEAD");
}

export async function POST(request: NextRequest): Promise<Response> {
  return proxy(request, "POST");
}
