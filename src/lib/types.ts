export type SourceType = "hls" | "dash" | "auto";

/** Jenis DRM yang dikenali. String kosong berarti tanpa DRM. */
export type DrmType = "" | "clearkey" | "widevine" | "playready" | "fairplay";

export interface PublicSource {
  index: number;
  type: SourceType;
  label: string;
  host: string;
  drm: boolean;
  drmType: DrmType;
}

export interface Channel {
  id: string;
  name: string;
  group: string;
  category: string;
  logo: string;
  sources: PublicSource[];
}

export interface CategoryInfo {
  name: string;
  count: number;
}

export interface PlaylistStatus {
  name: string;
  ok: boolean;
  count: number;
}

export interface ChannelsPayload {
  channels: Channel[];
  categories: CategoryInfo[];
  total: number;
  updatedAt: string;
  playlists: PlaylistStatus[];
}

export interface UpstreamHeaders {
  userAgent?: string;
  referrer?: string;
  origin?: string;
  /** Header tambahan (mis. x-faae-auth, cookie, authorization). */
  extra?: Record<string, string>;
}

/**
 * Metadata DRM yang sudah dinormalisasi dari playlist maupun gateway.
 * `keyId`/`key` hanya dipakai untuk ClearKey; `licenseUrl` untuk
 * Widevine/PlayReady.
 */
export interface SourceDrm {
  type: Exclude<DrmType, "">;
  keyId?: string;
  key?: string;
  licenseUrl?: string;
  headers?: Record<string, string>;
}

export interface InternalSource {
  url: string;
  type: SourceType;
  label: string;
  host: string;
  headers: UpstreamHeaders;
  licenseKey?: string;
  drm?: SourceDrm;
}

export interface InternalChannel {
  id: string;
  name: string;
  group: string;
  category: string;
  logo: string;
  sources: InternalSource[];
}

export interface StreamSourceResponse {
  proxyUrl: string;
  proxyPrefix?: string;
  type: SourceType;
  /** URL asli manifest (dipakai Shaka agar URL relatif tetap benar). */
  originalUrl?: string;
  /** PSSH Widevine (base64) untuk disuntikkan ke manifest bila MPD tidak memuatnya. */
  pssh?: string;
  clearKeys?: Record<string, string>;
  drmType?: DrmType;
  /** URL lisensi yang sudah diproksikan (untuk Widevine/PlayReady). */
  licenseUrl?: string;
}
