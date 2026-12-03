export function initialsOf(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return "TV";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function typeLabel(type: "hls" | "dash" | "auto"): string {
  if (type === "dash") return "DASH";
  if (type === "auto") return "AUTO";
  return "HLS";
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: "Inggris",
  eng: "Inggris",
  id: "Indonesia",
  in: "Indonesia",
  ind: "Indonesia",
  ms: "Melayu",
  may: "Melayu",
  ar: "Arab",
  zh: "Mandarin",
  chi: "Mandarin",
  ja: "Jepang",
  jpn: "Jepang",
  ko: "Korea",
  kor: "Korea",
  es: "Spanyol",
  spa: "Spanyol",
  fr: "Prancis",
  fre: "Prancis",
  de: "Jerman",
  ger: "Jerman",
  hi: "Hindi",
  hin: "Hindi",
  th: "Thai",
  tha: "Thai",
  tl: "Tagalog",
  fil: "Tagalog",
  pt: "Portugis",
  ru: "Rusia",
  tr: "Turki",
  vi: "Vietnam",
};

/** Nama bahasa yang ramah dibaca dari kode ISO (mis. "en" → "Inggris"). */
export function languageLabel(value?: string | null): string {
  if (!value) return "";
  const base = value.toLowerCase().split(/[-_]/)[0];
  return LANGUAGE_NAMES[base] ?? value.toUpperCase();
}

/** Label bitrate ringkas (mis. 4_500_000 → "4.5 Mbps"). */
export function bitrateLabel(bits?: number | null): string {
  if (!bits || !Number.isFinite(bits)) return "";
  if (bits >= 1_000_000) {
    return `${(bits / 1_000_000).toFixed(bits >= 10_000_000 ? 0 : 1)} Mbps`;
  }
  return `${Math.max(1, Math.round(bits / 1000))} kbps`;
}
