"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type shaka from "shaka-player";
import type { DrmType } from "@/lib/types";
import { bitrateLabel, languageLabel } from "@/lib/format";
import { playWithFallback } from "@/lib/tv";
import type { PlayerControlsApi } from "./PlayerOverlay";
import type { TrackSection } from "./PlayerTrackMenu";

interface DashPlayerProps {
  src: string;
  proxyPrefix: string;
  originalUrl?: string;
  pssh?: string;
  clearKeys?: Record<string, string>;
  drmType?: DrmType;
  licenseUrl?: string;
  poster?: string;
  onReady: () => void;
  onFatal: (message: string) => void;
  renderControls: (api: PlayerControlsApi) => ReactNode;
}

const LICENSE_KEY_SYSTEM: Partial<Record<DrmType, string>> = {
  widevine: "com.widevine.alpha",
  playready: "com.microsoft.playready",
  fairplay: "com.apple.fps",
};

/**
 * DASH + DRM player memakai Shaka Player.
 * - DASH manifest & segmen otomatis diproksikan lewat request filter.
 * - ClearKey dipasang langsung dari KID:KEY.
 * - Widevine/PlayReady memakai license URL yang sudah diproksikan
 *   (header lisensi dibawa oleh token proxy).
 * - Kualitas, audio, dan subtitle bisa dipilih dari menu track.
 */
export default function DashPlayer({
  src,
  proxyPrefix,
  originalUrl,
  pssh,
  clearKeys,
  drmType,
  licenseUrl,
  poster,
  onReady,
  onFatal,
  renderControls,
}: DashPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<shaka.Player | null>(null);
  const syncRef = useRef<((instance: shaka.Player) => void) | null>(null);
  const variantMapRef = useRef<Map<string, shaka.extern.Track>>(new Map());
  const audioMapRef = useRef<Map<string, shaka.extern.AudioTrack>>(new Map());
  const textMapRef = useRef<Map<string, shaka.extern.TextTrack>>(new Map());
  const [sections, setSections] = useState<TrackSection[]>([]);

  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let disposed = false;
    let player: shaka.Player | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;

    const clearStallTimer = () => {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    setSections([]);
    playerRef.current = null;
    syncRef.current = null;
    variantMapRef.current = new Map();
    audioMapRef.current = new Map();
    textMapRef.current = new Map();

    (async () => {
      try {
        const mod = await import("shaka-player");
        if (disposed) return;

        const shakaLib = mod.default;
        shakaLib.polyfill.installAll();

        if (!shakaLib.Player.isBrowserSupported()) {
          fatalRef.current("Browser ini tidak mendukung DASH/DRM.");
          return;
        }

        player = new shakaLib.Player();
        await player.attach(video);
        if (disposed) return;
        playerRef.current = player;

        const syncTracks = (instance: shaka.Player) => {
          if (disposed) return;

          const variants = instance.getVariantTracks();
          const variantByKey = new Map<string, shaka.extern.Track>();
          for (const track of variants) {
            if (!track.height) continue;
            const key = `v:${track.height}:${track.hdr ?? ""}`;
            const previous = variantByKey.get(key);
            if (!previous || (track.bandwidth ?? 0) > (previous.bandwidth ?? 0)) {
              variantByKey.set(key, track);
            }
          }
          variantMapRef.current = variantByKey;

          const abrEnabled = instance.getConfiguration().abr.enabled;
          const activeVariant = variants.find((track) => track.active);
          const activeVariantKey = activeVariant?.height
            ? `v:${activeVariant.height}:${activeVariant.hdr ?? ""}`
            : "";

          const qualityChoices = [
            {
              key: "auto",
              label: "Auto",
              detail: "Menyesuaikan bandwidth",
              active: abrEnabled,
            },
            ...[...variantByKey.entries()]
              .sort(
                (a, b) =>
                  (b[1].height ?? 0) - (a[1].height ?? 0) ||
                  (b[1].bandwidth ?? 0) - (a[1].bandwidth ?? 0),
              )
              .map(([key, track]) => ({
                key,
                label: track.height
                  ? `${track.height}p${track.hdr ? ` ${track.hdr}` : ""}`
                  : "Video",
                detail: [
                  track.width && track.height ? `${track.width}×${track.height}` : "",
                  bitrateLabel(track.bandwidth),
                ]
                  .filter(Boolean)
                  .join(" · "),
                active: !abrEnabled && key === activeVariantKey,
              })),
          ];

          const audioTracks = instance.getAudioTracks();
          const audioByKey = new Map<string, shaka.extern.AudioTrack>();
          const audioChoices = audioTracks.map((track, trackIndex) => {
            const key = `a:${track.id ?? trackIndex}`;
            audioByKey.set(key, track);
            return {
              key,
              label:
                track.label?.trim() ||
                languageLabel(track.language) ||
                `Audio ${trackIndex + 1}`,
              detail: [
                track.label?.trim() && track.language ? languageLabel(track.language) : "",
                track.channelsCount ? `${track.channelsCount} ch` : "",
                track.codecs ?? "",
              ]
                .filter(Boolean)
                .join(" · "),
              active: Boolean(track.active),
            };
          });
          audioMapRef.current = audioByKey;

          const textTracks = instance.getTextTracks();
          const textByKey = new Map<string, shaka.extern.TextTrack>();
          const activeTextTrack = textTracks.find((track) => track.active);
          const textChoices = [
            { key: "off", label: "Nonaktif", active: !activeTextTrack },
            ...textTracks.map((track, trackIndex) => {
              const key = `t:${track.id ?? trackIndex}`;
              textByKey.set(key, track);
              return {
                key,
                label:
                  track.label?.trim() ||
                  languageLabel(track.language) ||
                  `Subtitle ${trackIndex + 1}`,
                detail: [
                  languageLabel(track.language),
                  track.forced ? "forced" : "",
                  track.kind ?? "",
                ]
                  .filter(Boolean)
                  .join(" · "),
                active: Boolean(track.active),
              };
            }),
          ];
          textMapRef.current = textByKey;

          setSections([
            { id: "quality", title: "Kualitas", choices: qualityChoices },
            ...(audioChoices.length > 1
              ? [{ id: "audio", title: "Audio", choices: audioChoices }]
              : []),
            ...(textTracks.length > 0
              ? [{ id: "text", title: "Subtitle", choices: textChoices }]
              : []),
          ]);
        };
        syncRef.current = syncTracks;

        for (const eventName of [
          "trackschanged",
          "variantchanged",
          "audiotrackchanged",
          "textchanged",
        ]) {
          player.addEventListener(eventName, () => {
            if (!disposed && player) syncTracks(player);
          });
        }

        const drm: {
          clearKeys?: Record<string, string>;
          servers?: Record<string, string>;
          preferredKeySystems?: string[];
          parseInbandPsshEnabled?: boolean;
        } = {
          // Banyak MPD Vision+ tidak menyertakan <cenc:pssh>; PSSH hanya ada
          // di init segment, jadi parsing in-band harus diaktifkan.
          parseInbandPsshEnabled: true,
        };

        if (clearKeys && Object.keys(clearKeys).length > 0) {
          drm.clearKeys = clearKeys;
        }

        const keySystem = drmType ? LICENSE_KEY_SYSTEM[drmType] : undefined;
        if (licenseUrl && keySystem) {
          const absoluteLicense = /^https?:\/\//i.test(licenseUrl)
            ? licenseUrl
            : `${window.location.origin}${licenseUrl}`;
          drm.servers = { [keySystem]: absoluteLicense };
          // Paksa key system yang diminta gateway; di Windows Shaka bisa
          // memilih PlayReady padahal lisensi yang tersedia hanya Widevine.
          drm.preferredKeySystems = [keySystem];
        }

        if (Object.keys(drm).length > 0) {
          player.configure({ drm } as unknown as shaka.extern.PlayerConfiguration);
        }

        player.configure({
          streaming: {
            bufferingGoal: 30,
            rebufferingGoal: 2,
            // Jangan menunggu terlalu lama saat sumber memang mati (mis. gateway
            // upstream membalas 502): batasi retry agar fallback sumber cepat.
            retryParameters: { maxAttempts: 2, baseDelay: 400, timeout: 12_000 },
          },
        });
        player.configure({
          manifest: {
            retryParameters: { maxAttempts: 2, baseDelay: 400, timeout: 12_000 },
          },
        });

        const absolutePrefix = `${window.location.origin}${proxyPrefix}`;
        const relativeBase = originalUrl ?? src;

        const networkingEngine = player.getNetworkingEngine();
        networkingEngine?.registerRequestFilter((_type, request) => {
          request.uris = request.uris.map((uri) => {
            let absolute = uri;
            if (!/^https?:\/\//i.test(absolute)) {
              try {
                absolute = new URL(absolute, relativeBase).href;
              } catch {
                return uri;
              }
            }
            if (absolute.includes("/api/stream?")) return absolute;
            // Jangan proxy skema non-HTTP seperti data: (ClearKey) atau blob:.
            if (!/^https?:\/\//i.test(absolute)) return absolute;
            return `${absolutePrefix}${encodeURIComponent(absolute)}`;
          });
        });

        // Beberapa MPD (terutama Vision+) tidak menyertakan <cenc:pssh>,
        // sehingga Shaka sempat mengirim challenge kosong. Suntikkan PSSH
        // Widevine dari init segment agar challenge pertama sudah valid.
        networkingEngine?.registerResponseFilter((type, response) => {
          if (type === shakaLib.net.NetworkingEngine.RequestType.MANIFEST) {
            if (pssh && drmType === "widevine") {
              try {
                const data = response.data;
                const bytes =
                  data instanceof ArrayBuffer
                    ? new Uint8Array(data)
                    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
                let text = new TextDecoder().decode(bytes);

                if (text.includes("<MPD")) {
                  if (!/xmlns:cenc=/i.test(text)) {
                    text = text.replace(
                      /<MPD\b/,
                      '<MPD xmlns:cenc="urn:mpeg:cenc:2013"',
                    );
                  }

                  // Jangan lewati injeksi hanya karena MPD sudah punya
                  // <cenc:pssh> PlayReady. Yang dibutuhkan Shaka adalah PSSH
                  // di elemen ContentProtection Widevine itu sendiri.
                  text = text.replace(
                    /<ContentProtection\b[^>]*schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"[^>]*?(?:\/>|>[\s\S]*?<\/ContentProtection>)/gi,
                    (element: string) => {
                      if (/<cenc:pssh\b/i.test(element)) return element;
                      if (/\/>\s*$/i.test(element)) {
                        return `${element.replace(/\/>\s*$/, "")}><cenc:pssh>${pssh}</cenc:pssh></ContentProtection>`;
                      }
                      return element.replace(
                        /<\/ContentProtection>\s*$/i,
                        `<cenc:pssh>${pssh}</cenc:pssh></ContentProtection>`,
                      );
                    },
                  );

                  response.data = new TextEncoder().encode(text).buffer;
                }
              } catch {
                // Biarkan manifest asli: in-band PSSH tetap jadi fallback.
              }
            }

            // Shaka memakai response.uri (URL proxy) sebagai basis URL relatif.
            // Kembalikan ke URL manifest asli agar segmen relatif tidak
            // mengarah ke localhost/api/stream.
            if (originalUrl) {
              response.uri = originalUrl;
              response.originalUri = originalUrl;
            }
          }
        });

        player.addEventListener("error", (event: Event) => {
          if (disposed) return;
          const detail = (
            event as unknown as {
              detail?: {
                code?: number;
                category?: number;
                severity?: number;
                data?: unknown;
                message?: string;
              };
            }
          ).detail;
          // Error RECOVERABLE (severity 1) ditangani internal Shaka; jangan
          // memicu fallback sumber hanya karena gangguan sementara.
          if (detail?.severity === 1) return;
          // Sumber yang gagal akan otomatis diganti (lihat PlayerModal/TvPlayer),
          // jadi ini peringatan, bukan error aplikasi yang fatal.
          console.warn(
            "[RereTv] Sumber DASH bermasalah, mencoba sumber berikutnya: " +
              JSON.stringify({
                code: detail?.code,
                category: detail?.category,
                severity: detail?.severity,
                message: detail?.message,
                uri: Array.isArray(detail?.data) ? detail.data[0] : undefined,
              }),
          );
          fatalRef.current(detail?.message || "Gagal memutar stream DASH.");
        });

        const loadUrl = originalUrl ?? src;
        const absoluteSrc = /^https?:\/\//i.test(loadUrl)
          ? loadUrl
          : `${window.location.origin}${loadUrl}`;

        await player.load(absoluteSrc);
        if (disposed) return;

        syncTracks(player);
        readyRef.current();
        playWithFallback(video);

        // Manifest bisa termuat padahal init/segmen upstream gagal terus (mis.
        // gateway membalas 502 tanpa memicu event error). Watchdog memastikan
        // sumber yang macet tetap beralih ke sumber berikutnya.
        video.addEventListener("canplay", clearStallTimer);
        video.addEventListener("playing", clearStallTimer);
        clearStallTimer();
        stallTimer = setTimeout(() => {
          if (disposed || video.readyState >= 2 || video.currentTime > 0) return;
          fatalRef.current("Sumber DASH tidak merespons (timeout).");
        }, 15_000);
      } catch (error) {
        if (!disposed) {
          const message =
            error instanceof Error ? error.message : "Gagal memuat stream DASH/DRM.";
          fatalRef.current(`Stream DASH gagal: ${message}`);
        }
      }
    })();

    return () => {
      disposed = true;
      clearStallTimer();
      video.removeEventListener("canplay", clearStallTimer);
      video.removeEventListener("playing", clearStallTimer);
      if (playerRef.current === player) playerRef.current = null;
      syncRef.current = null;
      player?.destroy();
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [src, proxyPrefix, originalUrl, clearKeys, drmType, licenseUrl, pssh]);

  const selectTrack = useCallback((sectionId: string, key: string) => {
    const instance = playerRef.current;
    if (!instance) return;

    try {
      if (sectionId === "quality") {
        if (key === "auto") {
          instance.configure({ abr: { enabled: true } });
        } else {
          const track = variantMapRef.current.get(key);
          if (track) {
            instance.configure({ abr: { enabled: false } });
            instance.selectVariantTrack(track, true);
          }
        }
      } else if (sectionId === "audio") {
        const track = audioMapRef.current.get(key);
        if (track) instance.selectAudioTrack(track);
      } else if (sectionId === "text") {
        if (key === "off") {
          instance.selectTextTrack(null);
        } else {
          const track = textMapRef.current.get(key);
          if (track) instance.selectTextTrack(track);
        }
      }
      syncRef.current?.(instance);
    } catch {
      // Abaikan: track bisa hilang saat manifest live diperbarui.
    }
  }, []);

  const isLive = useCallback(() => Boolean(playerRef.current?.isLive()), []);

  /**
   * Lompat ke siaran langsung yang sebenarnya. `goToLive()` memakai ambang
   * internal Shaka, jadi setelahnya posisi dipaksa ke tepi seek range agar
   * delay benar-benar hilang.
   */
  const goLive = useCallback(() => {
    const instance = playerRef.current;
    if (!instance) return;
    try {
      instance.goToLive();
    } catch {
      // lanjut ke pemaksaan posisi di bawah
    }

    const video = videoRef.current;
    try {
      const { end } = instance.seekRange();
      if (video && Number.isFinite(end) && end > 0) {
        video.currentTime = Math.max(0, end - 0.5);
      }
    } catch {
      // seekRange belum tersedia; abaikan
    }
  }, []);

  return (
    <div className="video-shell">
      <video
        ref={videoRef}
        className="video"
        playsInline
        autoPlay
        poster={poster}
      />
      {renderControls({ videoRef, sections, onSelectTrack: selectTrack, isLive, onGoLive: goLive })}
    </div>
  );
}
