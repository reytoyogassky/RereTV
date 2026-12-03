import { clearKeysOfDrm, parseLicenseKey } from "./drm";
import type {
  DrmType,
  InternalSource,
  StreamSourceResponse,
  UpstreamHeaders,
} from "./types";
import { makeProxyPrefix, makeProxyUrl } from "./proxy";

/**
 * KODIPROP license_key umumnya berisi pasangan KID:KEY dalam hex,
 * contoh: "6ffb...765e:4abf...c2b9". Ini adalah ClearKey yang bisa
 * langsung dipakai Shaka Player tanpa license server.
 */
export function parseClearKeys(
  licenseKey?: string,
): Record<string, string> | undefined {
  return parseLicenseKey(licenseKey).clearKeys;
}

const WIDEVINE_SYSTEM_ID = "edef8ba979d64acea3c827dcd51d21ed";

interface ManifestDrm {
  encrypted: boolean;
  kids: string[];
  systems: Set<"widevine" | "playready" | "clearkey">;
}

/** Baca ContentProtection / default_KID agar metadata gateway bisa dicocokkan. */
function inspectManifest(text: string): ManifestDrm {
  const systems: ManifestDrm["systems"] = new Set();
  if (/edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i.test(text)) systems.add("widevine");
  if (/9a04f079-9840-4286-ab92-e65be0885f95/i.test(text)) systems.add("playready");
  if (/e2719d58-a985-b3c9-781a-b030af78d30e/i.test(text)) systems.add("clearkey");

  const kids = [
    ...new Set(
      [...text.matchAll(/default_KID="([^"]+)"/gi)]
        .map((match) => match[1].replace(/[{}-]/g, "").toLowerCase())
        .filter((kid) => /^[0-9a-f]{32}$/.test(kid)),
    ),
  ];

  const encrypted =
    /<ContentProtection\b/i.test(text) ||
    kids.length > 0 ||
    /<cenc:pssh\b/i.test(text);

  return { encrypted, kids, systems };
}

/**
 * Selaraskan metadata DRM dari playlist/gateway dengan isi MPD sebenarnya.
 * Gateway kadang salah label (ClearKey tanpa key yang cocok, MPD ternyata
 * Widevine, atau MPD justru tidak terenkripsi).
 */
function reconcileDrm(input: {
  declaredType: DrmType;
  clearKeys?: Record<string, string>;
  licenseUrl?: string;
  manifest: ManifestDrm | null;
}): { drmType: DrmType; clearKeys?: Record<string, string>; licenseUrl?: string } {
  const { manifest } = input;
  let clearKeys = input.clearKeys;

  // Manifest tidak bisa dibaca: percayai metadata gateway.
  if (!manifest) {
    return {
      drmType: input.declaredType,
      clearKeys,
      licenseUrl: input.licenseUrl,
    };
  }

  // MPD tanpa ContentProtection berarti segmen tidak terenkripsi. Jangan
  // biarkan ClearKey/license URL palsu membuat Shaka menolak stream.
  if (!manifest.encrypted) {
    return { drmType: "", clearKeys: undefined, licenseUrl: undefined };
  }

  // Buang KID yang tidak ada di MPD (key dari stream lain / sudah berubah).
  if (clearKeys && manifest.kids.length > 0) {
    const filtered: Record<string, string> = {};
    for (const kid of manifest.kids) {
      const key = clearKeys[kid];
      if (key) filtered[kid] = key;
    }
    clearKeys = Object.keys(filtered).length > 0 ? filtered : undefined;
  }

  if (input.declaredType === "clearkey" || clearKeys) {
    if (clearKeys) {
      return { drmType: "clearkey", clearKeys };
    }
    // Gateway bilang ClearKey tapi KID tidak cocok. Jika ada license URL
    // dan MPD benar-benar Widevine/PlayReady, pakai jalur lisensi itu.
    if (input.licenseUrl && manifest.systems.has("widevine")) {
      return { drmType: "widevine", licenseUrl: input.licenseUrl };
    }
    if (input.licenseUrl && manifest.systems.has("playready")) {
      return { drmType: "playready", licenseUrl: input.licenseUrl };
    }
    return { drmType: "clearkey" };
  }

  return {
    drmType: input.declaredType,
    clearKeys,
    licenseUrl: input.licenseUrl,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function readAscii(data: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(data[start + i] ?? 0);
  return out;
}

/**
 * Ambil box `pssh` milik Widevine dari init segment (MP4).
 * Banyak MPD Vision+ tidak menyertakan `<cenc:pssh>`, jadi PSSH hanya
 * tersedia di init segment. Dengan menyuntikkannya ke manifest, Shaka
 * langsung mengirim challenge lisensi yang valid (bukan challenge kosong).
 */
function extractWidevinePssh(data: Uint8Array): string | null {
  for (let i = 4; i + 8 <= data.length; i += 1) {
    if (readAscii(data, i, 4) !== "pssh") continue;

    const start = i - 4;
    const view = new DataView(data.buffer, data.byteOffset + start, 4);
    const size = view.getUint32(0);
    if (size < 28 || start + size > data.length) continue;

    const systemId = bytesToHex(data.subarray(start + 12, start + 28));
    if (systemId === WIDEVINE_SYSTEM_ID) {
      return Buffer.from(data.subarray(start, start + size)).toString("base64");
    }
  }
  return null;
}

/** Cari URL init segment pertama di manifest DASH. */
function findInitUrl(manifest: string, baseUrl: string): string | null {
  const representationId =
    manifest.match(/<Representation\b[^>]*\bid="([^"]+)"/i)?.[1] ?? "1";

  const candidates: string[] = [];
  for (const match of manifest.matchAll(
    /<SegmentTemplate\b[^>]*\binitialization="([^"]+)"/gi,
  )) {
    candidates.push(match[1]);
  }
  for (const match of manifest.matchAll(
    /<Initialization\b[^>]*\bsourceURL="([^"]+)"/gi,
  )) {
    candidates.push(match[1]);
  }

  for (const raw of candidates) {
    const value = raw.replace(/\$RepresentationID\$/g, representationId);
    if (value.includes("$")) continue;
    try {
      return new URL(value, baseUrl).href;
    } catch {
      // coba kandidat berikutnya
    }
  }
  return null;
}

function fetchHeaders(source: InternalSource): HeadersInit {
  const headers: Record<string, string> = {
    "user-agent":
      source.headers.userAgent ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    accept: "application/dash+xml, application/xml, text/xml, */*",
  };
  if (source.headers.referrer) headers.referer = source.headers.referrer;
  if (source.headers.origin) headers.origin = source.headers.origin;
  for (const [name, value] of Object.entries(source.headers.extra ?? {})) {
    if (value) headers[name] = value;
  }
  return headers;
}

/**
 * Header untuk request lisensi: gabungan header stream dan header khusus
 * lisensi dari gateway (mis. Referer Vision+ / RCTI+).
 */
function licenseHeaders(source: InternalSource): UpstreamHeaders {
  const extra: Record<string, string> = { ...(source.headers.extra ?? {}) };
  let userAgent = source.headers.userAgent;
  let referrer = source.headers.referrer;
  let origin = source.headers.origin;

  for (const [rawName, value] of Object.entries(source.drm?.headers ?? {})) {
    const name = rawName.toLowerCase();
    if (!value) continue;
    if (name === "user-agent") userAgent = value;
    else if (name === "referer" || name === "referrer") referrer = value;
    else if (name === "origin") origin = value;
    else extra[name] = value;
  }

  return {
    ...(userAgent ? { userAgent } : {}),
    ...(referrer ? { referrer } : {}),
    ...(origin ? { origin } : {}),
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
}

function clearKeysOf(source: InternalSource): Record<string, string> | undefined {
  return (
    clearKeysOfDrm(source.drm) ??
    parseLicenseKey(source.licenseKey).clearKeys ??
    parseClearKeys(source.licenseKey)
  );
}

/**
 * Untuk DASH, Shaka membutuhkan prefiks proxy yang bisa dipakai untuk
 * semua request turunan (manifest, segmen, inisialisasi, lisensi).
 * Token sesi membatasi host yang boleh diakses.
 */
export async function prepareSource(
  source: InternalSource,
): Promise<StreamSourceResponse> {
  const proxyUrl = makeProxyUrl(source.url, source.headers);
  const clearKeys = clearKeysOf(source);
  const declaredType: DrmType =
    source.drm?.type ??
    (clearKeys ? "clearkey" : source.drm?.licenseUrl ? "widevine" : "");
  const declaredLicenseUrl = source.drm?.licenseUrl;

  if (source.type !== "dash") {
    return {
      proxyUrl,
      type: source.type,
      ...(clearKeys ? { clearKeys } : {}),
      ...(declaredType ? { drmType: declaredType } : {}),
      ...(declaredLicenseUrl
        ? { licenseUrl: makeProxyUrl(declaredLicenseUrl, licenseHeaders(source)) }
        : {}),
    };
  }
  const hosts = new Set<string>();

  const addHost = (value: string) => {
    try {
      const host = new URL(value).host.toLowerCase();
      if (host) hosts.add(host);
    } catch {
      // abaikan URL tidak valid
    }
  };

  addHost(source.url);
  let manifestUrl = source.url;
  let pssh: string | undefined;
  let manifestDrm: ManifestDrm | null = null;

  try {
    const response = await fetch(source.url, {
      headers: fetchHeaders(source),
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

    if (response.ok) {
      addHost(response.url);
      if (response.url) manifestUrl = response.url;
      const text = await response.text();
      manifestDrm = inspectManifest(text);

      if (text.length < 6_000_000) {
        // Kumpulkan host dari BaseURL / media / initialization / Laurl.
        for (const match of text.matchAll(/(?:https?:)?\/\/([^/"'\s<>]+)/gi)) {
          const host = match[1].toLowerCase();
          if (host.includes(".") || host.includes(":")) hosts.add(host);
        }
      }

      const isWidevine =
        declaredType === "widevine" || manifestDrm.systems.has("widevine");

      if (isWidevine) {
        const initUrl = findInitUrl(text, manifestUrl);
        if (initUrl) {
          addHost(initUrl);
          try {
            const initResponse = await fetch(initUrl, {
              headers: fetchHeaders(source),
              redirect: "follow",
              cache: "no-store",
              signal: AbortSignal.timeout(10_000),
            });
            if (initResponse.ok) {
              const initData = new Uint8Array(await initResponse.arrayBuffer());
              pssh = extractWidevinePssh(initData) ?? undefined;
            }
          } catch {
            // Gagal ambil init: biarkan Shaka memakai in-band PSSH.
          }
        }
      }
    }
  } catch {
    // Tetap lanjut: biasanya segmen berada di host manifest.
  }

  const reconciled = reconcileDrm({
    declaredType,
    clearKeys,
    licenseUrl: declaredLicenseUrl,
    manifest: manifestDrm,
  });

  return {
    proxyUrl,
    proxyPrefix: makeProxyPrefix([...hosts], source.headers),
    type: "dash",
    originalUrl: manifestUrl,
    ...(reconciled.drmType === "widevine" && pssh ? { pssh } : {}),
    ...(reconciled.clearKeys ? { clearKeys: reconciled.clearKeys } : {}),
    ...(reconciled.drmType ? { drmType: reconciled.drmType } : {}),
    ...(reconciled.licenseUrl
      ? { licenseUrl: makeProxyUrl(reconciled.licenseUrl, licenseHeaders(source)) }
      : {}),
  };
}
