import crypto from "node:crypto";

/**
 * Gateway resmi FaaeTV. Endpoint ini menyediakan URL stream bertanda tangan
 * (sig/ip/exp) plus metadata DRM (ClearKey key langsung / Widevine license).
 * Secret hanya dipakai di server dan tidak pernah dikirim ke client.
 */
const GATEWAY_BASE = (
  process.env.FAAETV_GATEWAY_BASE || "https://tv.ferarchel-faeetv.web.id"
).replace(/\/+$/, "");

const GATEWAY_SECRET =
  process.env.FAAETV_GATEWAY_SECRET || "FaaeTV-Official-2026";

export interface GatewayServer {
  name?: string;
  streamUrl?: string;
  drmType?: string;
  drmUrl?: string;
  drmKeyId?: string;
  drmKey?: string;
  licenseHeaderKey?: string;
  licenseHeaderValue?: string;
  isHidden?: boolean;
}

export interface GatewayChannel {
  category?: string;
  channelName?: string;
  isHidden?: boolean;
  logoUrl?: string;
  tvgId?: string;
  servers?: GatewayServer[];
}

export interface GatewayResult {
  ok: boolean;
  channels: GatewayChannel[];
  error?: string;
}

let deviceIdCache = "";

/** Device ID 16 hex, cukup untuk ditandatangani gateway (tidak perlu unik). */
function deviceId(): string {
  if (!deviceIdCache) deviceIdCache = crypto.randomBytes(8).toString("hex");
  return deviceIdCache;
}

export function gatewayAuthHeaders(): Record<string, string> {
  const id = deviceId();
  const timestamp = Date.now();
  const signature = crypto
    .createHmac("sha256", GATEWAY_SECRET)
    .update(`${id}:${timestamp}`)
    .digest("hex");

  return {
    "X-Faae-Device-Id": id,
    "X-Faae-Timestamp": String(timestamp),
    "X-Faae-Signature": signature,
    "user-agent": "FaaeTV/1.26.22 (web)",
    accept: "application/json, */*",
  };
}

function normalizeChannel(raw: unknown): GatewayChannel | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as GatewayChannel;
  if (!item.channelName || !Array.isArray(item.servers)) return null;

  const servers = item.servers.filter(
    (server) =>
      server &&
      !server.isHidden &&
      typeof server.streamUrl === "string" &&
      /^https?:\/\//i.test(server.streamUrl),
  );

  if (servers.length === 0) return null;
  return { ...item, servers };
}

export async function fetchGatewayChannels(): Promise<GatewayResult> {
  const id = deviceId();
  const url = `${GATEWAY_BASE}/api/v2/app/channels?deviceId=${encodeURIComponent(id)}`;

  try {
    const response = await fetch(url, {
      headers: gatewayAuthHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const json = (await response.json()) as unknown;
    const list = Array.isArray(json)
      ? json
      : ((json as { channels?: unknown; data?: unknown }).channels ??
        (json as { data?: unknown }).data ??
        []);

    if (!Array.isArray(list)) throw new Error("Format gateway tidak dikenal");

    const channels = list
      .map(normalizeChannel)
      .filter((item): item is GatewayChannel => Boolean(item));

    if (channels.length === 0) throw new Error("Gateway tidak mengembalikan channel");

    return { ok: true, channels };
  } catch (error) {
    return {
      ok: false,
      channels: [],
      error: error instanceof Error ? error.message : "Gagal memuat gateway",
    };
  }
}
