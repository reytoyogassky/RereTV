import type { Channel } from "./types";

export const STORAGE = {
  favorites: "reretv:favorites",
  recent: "reretv:recent",
  volume: "reretv:volume",
  hint: "reretv:hint",
  // Kunci lama (sebelum rename ke RereTv) dibaca sekali supaya favorit tidak hilang.
  legacyFavorites: "faaetv:favorites",
  legacyRecent: "faaetv:recent",
} as const;

export const TAB_ALL = "all";
export const TAB_FAV = "fav";
export const TAB_RECENT = "recent";
export const TAB_CAT_PREFIX = "cat:";

export interface ListTab {
  id: string;
  label: string;
  count: number;
}

export function readStringList(key: string, legacyKey?: string): string[] {
  for (const candidate of legacyKey ? [key, legacyKey] : [key]) {
    try {
      const raw = localStorage.getItem(candidate);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string");
      }
    } catch {
      // localStorage tidak tersedia / data rusak
    }
  }
  return [];
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // abaikan
  }
}

/** Nomor channel 3 digit, mis. 7 → "007". */
export function pad(value: number, width = 3): string {
  return String(value).padStart(width, "0");
}

export function filterByTab(
  channels: Channel[],
  tabId: string,
  favoriteSet: Set<string>,
  recentIds: string[],
): Channel[] {
  if (tabId === TAB_ALL) return channels;
  if (tabId === TAB_FAV) return channels.filter((channel) => favoriteSet.has(channel.id));
  if (tabId === TAB_RECENT) {
    const lookup = new Map(channels.map((channel) => [channel.id, channel]));
    return recentIds
      .map((id) => lookup.get(id))
      .filter((channel): channel is Channel => Boolean(channel));
  }
  if (tabId.startsWith(TAB_CAT_PREFIX)) {
    const name = tabId.slice(TAB_CAT_PREFIX.length);
    return channels.filter((channel) => channel.category === name);
  }
  return channels;
}

export function matchesQuery(channel: Channel, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return `${channel.name} ${channel.group} ${channel.category}`.toLowerCase().includes(needle);
}

/**
 * Putar video; kalau autoplay bersuara diblokir browser, ulangi dalam keadaan
 * mute dan tandai `data-auto-muted` supaya overlay bisa memberi tahu pengguna.
 */
export function playWithFallback(video: HTMLVideoElement): void {
  video.play().catch(() => {
    if (video.muted) return;
    video.dataset.autoMuted = "1";
    video.muted = true;
    video.play().catch(() => {
      delete video.dataset.autoMuted;
    });
  });
}
