import type {
  Channel,
  ChannelsPayload,
  InternalChannel,
  InternalSource,
  PlaylistStatus,
  PublicSource,
  SourceType,
} from "./types";
import { parseM3U, type RawEntry, type RawSource } from "./m3u";
import {
  buildSourceDrm,
  normalizeDrmType,
  parseHeaderSpec,
  splitUpstreamHeaders,
} from "./drm";
import {
  fetchGatewayChannels,
  fetchGatewayEvents,
  type GatewayChannel,
  type GatewayEvent,
  type GatewayServer,
} from "./gateway";

export const PLAYLISTS = [
  {
    name: "Playlist 1",
    url: "https://faaetv-engine-server.ferarchel28.workers.dev/vps_playlist_1.m3u",
  },
  {
    name: "Playlist 2",
    url: "https://faaetv-engine-server.ferarchel28.workers.dev/vps_playlist_2.m3u",
  },
] as const;

const CATEGORY_DEFS: { name: string; groups: string[] }[] = [
  { name: "Events", groups: ["events"] },
  {
    name: "Nasional",
    groups: [
      "nasional",
      "indonesia channels",
      "daerah",
      "local channels",
      "indonesian entertainment & movies",
    ],
  },
  { name: "Sports", groups: ["sports channels", "sports"] },
  { name: "Movies", groups: ["movies", "premium movies"] },
  {
    name: "Hiburan",
    groups: ["entertainment", "entertainment & lifestyle", "lifestyle"],
  },
  { name: "Berita", groups: ["news", "news channel"] },
  { name: "Anak", groups: ["kids channel", "kids"] },
  { name: "Pengetahuan", groups: ["knowledge", "knowledge and documentary"] },
  { name: "Musik & Radio", groups: ["music", "internet radio"] },
  { name: "Religi", groups: ["religi", "moslem channel", "christian channels"] },
  {
    name: "Internasional",
    groups: [
      "australia",
      "malaysia",
      "mediacorp singapore",
      "brunei",
      "china",
      "korean channels",
    ],
  },
  { name: "FAST", groups: ["pluto", "samsung", "tcl", "xumo", "roku", "airtel"] },
];

const CATEGORY_ORDER = [...CATEGORY_DEFS.map((def) => def.name), "Lainnya"];

const GROUP_TO_CATEGORY = new Map<string, string>();
for (const def of CATEGORY_DEFS) {
  for (const group of def.groups) GROUP_TO_CATEGORY.set(group, def.name);
}

/** Kategori gateway resmi -> nama grup yang dikenali kategori internal. */
const GATEWAY_GROUPS: Record<string, string> = {
  events: "Events",
  indonesia: "Indonesia Channels",
  sports: "Sports",
  "premium movie": "Premium Movies",
  knowledge: "Knowledge",
  kids: "Kids",
  religi: "Religi",
};

function categoryOf(group: string): string {
  return GROUP_TO_CATEGORY.get(group.toLowerCase()) ?? "Lainnya";
}

function gatewayGroup(category?: string): string {
  const key = (category ?? "").trim().toLowerCase();
  return GATEWAY_GROUPS[key] ?? (category?.trim() || "Lainnya");
}

function detectType(url: string): SourceType {
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (path.endsWith(".m3u8")) return "hls";
    if (path.endsWith(".mpd")) return "dash";
  } catch {
    // biarkan auto
  }
  return "auto";
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "stream";
  }
}

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function channelId(key: string): string {
  const slug = key
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "channel"}-${fnv1a(key)}`;
}

/**
 * Kunci merge yang toleran perbedaan penulisan antar sumber:
 * "Trans TV" / "TransTV" / "Trans TV HD" -> "transtv".
 */
function mergeKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(fhd|uhd|hevc|hq|sd|hd|4k|8k)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

function sourceRank(source: RawSource): number {
  const type = detectType(source.url);
  const typeScore = type === "hls" ? 0 : type === "dash" ? 1 : 2;
  const drmType = normalizeDrmType(source.drmType);
  const drmScore =
    drmType === ""
      ? 0
      : drmType === "clearkey"
        ? 1
        : drmType === "widevine" || drmType === "playready"
          ? 2
          : 3;
  const priority = source.priority ?? 1;
  const secureScore = source.url.startsWith("https://") ? 0 : 1;
  return priority * 1000 + typeScore * 100 + drmScore * 10 + secureScore;
}

interface MergedChannel {
  key: string;
  name: string;
  logo: string;
  group: string;
  sources: RawSource[];
}

function mergeEntries(entries: RawEntry[]): MergedChannel[] {
  const merged = new Map<string, MergedChannel>();

  for (const entry of entries) {
    const key = mergeKey(entry.name);
    if (!key) continue;

    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        key,
        name: entry.name.trim(),
        logo: entry.logo,
        group: entry.group,
        sources: [...entry.sources],
      });
      continue;
    }

    if (!existing.logo && entry.logo) existing.logo = entry.logo;
    if (
      categoryOf(existing.group) === "Lainnya" &&
      categoryOf(entry.group) !== "Lainnya"
    ) {
      existing.group = entry.group;
    }

    for (const source of entry.sources) {
      if (!existing.sources.some((item) => item.url === source.url)) {
        existing.sources.push(source);
      }
    }
  }

  return [...merged.values()];
}

function toInternalChannel(merged: MergedChannel): InternalChannel {
  const sorted = [...merged.sources].sort((a, b) => sourceRank(a) - sourceRank(b));

  const sources: InternalSource[] = sorted.map((source, sourceIndex) => {
    // Nama sumber dibuat sederhana dan berurutan: Server 1, Server 2, dst.
    const label = `Server ${sourceIndex + 1}`;

    const drm = buildSourceDrm({
      drmType: source.drmType,
      licenseKey: source.licenseKey,
      licenseUrl: source.licenseUrl,
      licenseHeaders: source.licenseHeaders,
    });

    const extra = source.extraHeaders ?? {};
    const hasExtra = Object.keys(extra).length > 0;

    return {
      url: source.url,
      type: detectType(source.url),
      label,
      host: hostOf(source.url),
      headers: {
        ...(source.userAgent ? { userAgent: source.userAgent } : {}),
        ...(source.referrer ? { referrer: source.referrer } : {}),
        ...(source.origin ? { origin: source.origin } : {}),
        ...(hasExtra ? { extra: { ...extra } } : {}),
      },
      ...(source.licenseKey ? { licenseKey: source.licenseKey } : {}),
      ...(drm ? { drm } : {}),
    };
  });

  return {
    id: channelId(merged.key),
    name: merged.name,
    group: merged.group,
    category: categoryOf(merged.group),
    logo: merged.logo,
    sources,
  };
}

function toPublicChannel(channel: InternalChannel): Channel {
  const sources: PublicSource[] = channel.sources.map((source, index) => ({
    index,
    type: source.type,
    label: source.label,
    host: source.host,
    drm: Boolean(source.drm || source.licenseKey),
    drmType: source.drm?.type ?? "",
  }));

  return {
    id: channel.id,
    name: channel.name,
    group: channel.group,
    category: channel.category,
    logo: channel.logo,
    sources,
  };
}

interface LoadedPlaylist {
  status: PlaylistStatus;
  entries: RawEntry[];
  eventEntries?: RawEntry[];
  eventStatus?: PlaylistStatus;
}

async function loadPlaylist(name: string, url: string): Promise<LoadedPlaylist> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        accept: "application/x-mpegURL, application/vnd.apple.mpegurl, text/plain, */*",
      },
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const entries = parseM3U(await response.text());
    if (entries.length === 0) throw new Error("Playlist kosong");

    return {
      status: { name, ok: true, count: entries.length },
      entries,
    };
  } catch {
    return {
      status: { name, ok: false, count: 0 },
      entries: [],
    };
  }
}

function gatewayRawSource(
  server: GatewayServer,
  eventHeaders: Record<string, string> = {},
): RawSource | null {
  const url = (server.streamUrl ?? "").trim();
  if (!/^https?:\/\//i.test(url)) return null;

  // Header event (tingkat acara) digabung dengan header server; header server
  // menang bila nama sama.
  const headerMap = {
    ...eventHeaders,
    ...parseHeaderSpec(server.licenseHeaderKey, server.licenseHeaderValue),
    ...Object.fromEntries(
      Object.entries(server.headers ?? {}).map(([name, value]) => [
        name.toLowerCase().trim(),
        String(value ?? "").trim(),
      ]),
    ),
  };
  const upstream = splitUpstreamHeaders(headerMap);
  const drmType = normalizeDrmType(server.drmType);
  const keyId = (server.drmKeyId ?? "").trim();
  const key = (server.drmKey ?? "").trim();
  const licenseUrl = (server.drmUrl ?? "").trim();

  return {
    url,
    userAgent: upstream.userAgent ?? "",
    referrer: upstream.referrer ?? "",
    origin: upstream.origin ?? "",
    licenseKey: keyId && key ? `${hex(keyId)}:${hex(key)}` : "",
    variant: (server.name ?? "").trim(),
    priority: 0,
    ...(drmType ? { drmType } : {}),
    ...(licenseUrl ? { licenseUrl } : {}),
    ...(Object.keys(headerMap).length > 0 ? { licenseHeaders: headerMap } : {}),
    ...(upstream.extra && Object.keys(upstream.extra).length > 0
      ? { extraHeaders: upstream.extra }
      : {}),
  };
}

function hex(value: string): string {
  return value.replace(/[{}-]/g, "").toLowerCase();
}

function toGatewayEntry(channel: GatewayChannel): RawEntry | null {
  const name = (channel.channelName ?? "").trim();
  if (!name || channel.isHidden) return null;

  const sources = (channel.servers ?? [])
    .map((server) => gatewayRawSource(server))
    .filter((source): source is RawSource => Boolean(source));

  if (sources.length === 0) return null;

  return {
    name,
    tvgId: channel.tvgId ?? "",
    logo: channel.logoUrl ?? "",
    group: gatewayGroup(channel.category),
    sources,
  };
}

/**
 * Hanya event yang sedang LIVE yang dijadikan channel. Event yang belum mulai
 * memakai video standby (MP4) di gateway dan tidak bisa diputar oleh player
 * HLS/DASH, sedangkan event yang sudah selesai tidak ada gunanya.
 */
function toGatewayEventEntry(event: GatewayEvent): RawEntry | null {
  if (!event.isLive || event.isHidden) return null;

  const base = (event.channelName ?? "").trim();
  if (!base) return null;

  const subtitle = (event.subtitle ?? "").trim();
  const name = subtitle ? `${base}: ${subtitle}` : base;

  const eventHeaders: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(event.headers ?? {})) {
    const headerName = rawName.toLowerCase().trim();
    const headerValue = String(rawValue ?? "").trim();
    if (headerName && headerValue) eventHeaders[headerName] = headerValue;
  }

  const sources = (event.servers ?? [])
    .map((server) => gatewayRawSource(server, eventHeaders))
    .filter((source): source is RawSource => Boolean(source));

  if (sources.length === 0) return null;

  return {
    name,
    tvgId: event.id ?? "",
    logo: event.logoUrl ?? event.image ?? "",
    group: "Events",
    sources,
  };
}

async function loadGateway(): Promise<LoadedPlaylist> {
  const [result, eventResult] = await Promise.all([
    fetchGatewayChannels(),
    fetchGatewayEvents(),
  ]);

  const entries = result.channels
    .map(toGatewayEntry)
    .filter((entry): entry is RawEntry => Boolean(entry));

  const eventEntries = eventResult.events
    .map(toGatewayEventEntry)
    .filter((entry): entry is RawEntry => Boolean(entry));

  return {
    status: {
      name: "Gateway Resmi",
      ok: result.ok && entries.length > 0,
      count: entries.length,
    },
    entries,
    eventEntries,
    eventStatus: {
      name: "Gateway Events",
      ok: eventResult.ok,
      count: eventEntries.length,
    },
  };
}

interface CacheState {
  data: ChannelsPayload | null;
  internal: InternalChannel[];
  builtAt: number;
  pending: Promise<void> | null;
}

const globalCache = globalThis as typeof globalThis & {
  __faaetvCache?: CacheState;
};

const cache: CacheState =
  globalCache.__faaetvCache ??
  (globalCache.__faaetvCache = {
    data: null,
    internal: [],
    builtAt: 0,
    pending: null,
  });

const CACHE_TTL_MS = 5 * 60 * 1000;

async function buildChannels(): Promise<void> {
  const [loaded, gateway] = await Promise.all([
    Promise.all(PLAYLISTS.map((playlist) => loadPlaylist(playlist.name, playlist.url))),
    loadGateway(),
  ]);

  // Gateway diletakkan lebih dulu agar sumber resmi (URL bertanda tangan +
  // metadata DRM) menang saat nama channel sama dengan playlist M3U.
  const entries = [
    ...(gateway.eventEntries ?? []),
    ...gateway.entries,
    ...loaded.flatMap((item) => item.entries),
  ];
  if (entries.length === 0) {
    throw new Error("Semua playlist gagal dimuat");
  }

  const internal = mergeEntries(entries)
    .map(toInternalChannel)
    .filter((channel) => channel.sources.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "id"));

  const channels = internal.map(toPublicChannel);

  const counts = new Map<string, number>();
  for (const channel of channels) {
    counts.set(channel.category, (counts.get(channel.category) ?? 0) + 1);
  }

  const categories = CATEGORY_ORDER.filter((name) => (counts.get(name) ?? 0) > 0).map(
    (name) => ({ name, count: counts.get(name) ?? 0 }),
  );

  cache.internal = internal;
  cache.data = {
    channels,
    categories,
    total: channels.length,
    updatedAt: new Date().toISOString(),
    playlists: [
      ...loaded.map((item) => item.status),
      gateway.status,
      ...(gateway.eventStatus ? [gateway.eventStatus] : []),
    ],
  };
  cache.builtAt = Date.now();
}

export async function getChannels(force = false): Promise<ChannelsPayload> {
  const isFresh = cache.data && Date.now() - cache.builtAt < CACHE_TTL_MS;
  if (isFresh && !force) return cache.data as ChannelsPayload;

  if (!cache.pending) {
    cache.pending = buildChannels().finally(() => {
      cache.pending = null;
    });
  }

  try {
    await cache.pending;
  } catch (error) {
    if (cache.data) return cache.data;
    throw error;
  }

  return cache.data as ChannelsPayload;
}

export async function getInternalChannel(id: string): Promise<InternalChannel | null> {
  await getChannels();
  return cache.internal.find((channel) => channel.id === id) ?? null;
}
