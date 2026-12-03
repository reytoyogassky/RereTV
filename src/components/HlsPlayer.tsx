"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type Hls from "hls.js";
import { bitrateLabel, languageLabel } from "@/lib/format";
import { playWithFallback } from "@/lib/tv";
import type { PlayerControlsApi } from "./PlayerOverlay";
import type { TrackSection } from "./PlayerTrackMenu";

interface HlsPlayerProps {
  src: string;
  poster?: string;
  onReady: () => void;
  onFatal: (message: string) => void;
  renderControls: (api: PlayerControlsApi) => ReactNode;
}

export default function HlsPlayer({
  src,
  poster,
  onReady,
  onFatal,
  renderControls,
}: HlsPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const syncRef = useRef<((instance: Hls) => void) | null>(null);
  const [sections, setSections] = useState<TrackSection[]>([]);

  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let disposed = false;
    let hls: Hls | null = null;
    let mediaRecoveries = 0;

    setSections([]);
    hlsRef.current = null;
    syncRef.current = null;

    const tryPlay = () => {
      if (!disposed) playWithFallback(video);
    };

    const nativeLoaded = () => {
      if (disposed) return;
      readyRef.current();
      tryPlay();
    };
    const nativeError = () => {
      if (!disposed) fatalRef.current("Stream HLS tidak dapat diputar di browser ini.");
    };

    (async () => {
      try {
        const mod = await import("hls.js");
        if (disposed) return;

        const HlsCtor = mod.default;

        if (HlsCtor.isSupported()) {
          const instance = new HlsCtor({
            enableWorker: true,
            lowLatencyMode: true,
            backBufferLength: 30,
            maxBufferLength: 40,
            manifestLoadingTimeOut: 15_000,
            levelLoadingTimeOut: 15_000,
            fragLoadingTimeOut: 30_000,
          });
          hls = instance;
          hlsRef.current = instance;

          const syncTracks = (current: Hls) => {
            if (disposed) return;

            const manualLevel = current.manualLevel;
            const levels = current.levels ?? [];
            const qualityChoices = [
              {
                key: "auto",
                label: "Auto",
                detail: "Menyesuaikan bandwidth",
                active: manualLevel === -1,
              },
              ...levels
                .map((level, levelIndex) => ({ level, levelIndex }))
                .sort(
                  (a, b) =>
                    (b.level.height ?? 0) - (a.level.height ?? 0) ||
                    (b.level.bitrate ?? 0) - (a.level.bitrate ?? 0),
                )
                .map(({ level, levelIndex }) => ({
                  key: String(levelIndex),
                  label: level.height
                    ? `${level.height}p`
                    : level.name || `Level ${levelIndex + 1}`,
                  detail: [
                    level.width && level.height ? `${level.width}×${level.height}` : "",
                    bitrateLabel(level.bitrate),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  active: manualLevel === levelIndex,
                })),
            ];

            const audioTracks = current.audioTracks ?? [];
            const audioChoices = audioTracks.map((track, trackIndex) => {
              const id = track.id ?? trackIndex;
              const label =
                track.name?.trim() ||
                languageLabel(track.lang) ||
                `Audio ${trackIndex + 1}`;
              return {
                key: String(id),
                label,
                detail: [
                  track.name?.trim() && track.lang ? languageLabel(track.lang) : "",
                  track.channels ? `${track.channels} ch` : "",
                  track.default ? "default" : "",
                ]
                  .filter(Boolean)
                  .join(" · "),
                active: id === current.audioTrack,
              };
            });

            const subtitleTracks = current.subtitleTracks ?? [];
            const textChoices = [
              {
                key: "off",
                label: "Nonaktif",
                active: !current.subtitleDisplay || current.subtitleTrack < 0,
              },
              ...subtitleTracks.map((track, trackIndex) => {
                const id = track.id ?? trackIndex;
                return {
                  key: String(id),
                  label:
                    track.name?.trim() ||
                    languageLabel(track.lang) ||
                    `Subtitle ${trackIndex + 1}`,
                  detail: [languageLabel(track.lang), track.forced ? "forced" : ""]
                    .filter(Boolean)
                    .join(" · "),
                  active: current.subtitleDisplay && id === current.subtitleTrack,
                };
              }),
            ];

            setSections([
              { id: "quality", title: "Kualitas", choices: qualityChoices },
              ...(audioChoices.length > 1
                ? [{ id: "audio", title: "Audio", choices: audioChoices }]
                : []),
              ...(subtitleTracks.length > 0
                ? [{ id: "text", title: "Subtitle", choices: textChoices }]
                : []),
            ]);
          };
          syncRef.current = syncTracks;

          instance.loadSource(src);
          instance.attachMedia(video);

          instance.on(HlsCtor.Events.MANIFEST_PARSED, () => {
            if (disposed) return;
            syncTracks(instance);
            readyRef.current();
            tryPlay();
          });

          instance.on(HlsCtor.Events.LEVELS_UPDATED, () => syncTracks(instance));
          instance.on(HlsCtor.Events.LEVEL_SWITCHED, () => syncTracks(instance));
          instance.on(HlsCtor.Events.AUDIO_TRACK_SWITCHED, () => syncTracks(instance));
          instance.on(HlsCtor.Events.AUDIO_TRACKS_UPDATED, () => syncTracks(instance));
          instance.on(HlsCtor.Events.SUBTITLE_TRACK_SWITCH, () => syncTracks(instance));
          instance.on(HlsCtor.Events.SUBTITLE_TRACKS_UPDATED, () => syncTracks(instance));

          instance.on(HlsCtor.Events.ERROR, (_event, data) => {
            if (disposed || !data.fatal) return;

            if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
              mediaRecoveries += 1;
              instance.recoverMediaError();
              return;
            }

            fatalRef.current(`Stream HLS gagal (${data.details}).`);
          });
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.addEventListener("loadedmetadata", nativeLoaded);
          video.addEventListener("error", nativeError);
          video.src = src;
        } else {
          fatalRef.current("Browser ini tidak mendukung pemutaran HLS.");
        }
      } catch {
        if (!disposed) fatalRef.current("Gagal memuat pemutar HLS.");
      }
    })();

    return () => {
      disposed = true;
      syncRef.current = null;
      hlsRef.current = null;
      hls?.destroy();
      video.removeEventListener("loadedmetadata", nativeLoaded);
      video.removeEventListener("error", nativeError);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);

  const selectTrack = useCallback((sectionId: string, key: string) => {
    const instance = hlsRef.current;
    if (!instance) return;

    if (sectionId === "quality") {
      instance.currentLevel = key === "auto" ? -1 : Number(key);
    } else if (sectionId === "audio") {
      instance.audioTrack = Number(key);
    } else if (sectionId === "text") {
      if (key === "off") {
        instance.subtitleDisplay = false;
        instance.subtitleTrack = -1;
      } else {
        instance.subtitleDisplay = true;
        instance.subtitleTrack = Number(key);
      }
    }

    syncRef.current?.(instance);
  }, []);

  /**
   * Deteksi live yang tahan ABR: level yang aktif/termuat bisa berbeda dari
   * level 0 (dan detailnya belum tentu sudah ada), jadi periksa level aktif,
   * lalu level mana pun yang detailnya sudah termuat, lalu `liveSyncPosition`.
   */
  const isLive = useCallback(() => {
    const instance = hlsRef.current;
    if (!instance) return false;

    const levels = instance.levels ?? [];
    for (const index of [instance.currentLevel, instance.loadLevel]) {
      if (typeof index === "number" && index >= 0) {
        const details = levels[index]?.details;
        if (details) return Boolean(details.live);
      }
    }

    const anyDetails = levels.find((level) => level.details)?.details;
    if (anyDetails) return Boolean(anyDetails.live);

    // Playlist belum terurai: posisi live-sync hanya diisi untuk stream live.
    return typeof instance.liveSyncPosition === "number";
  }, []);

  /**
   * Lompat ke siaran langsung yang sebenarnya: buang posisi tertinggal dengan
   * memuat ulang segmen dari tepi paling akhir, bukan sekadar seek ke
   * `liveSyncPosition` yang masih menyisakan delay beberapa segmen.
   */
  const goLive = useCallback(() => {
    const instance = hlsRef.current;
    const video = videoRef.current;
    if (!video) return;

    const { seekable } = video;
    const edge =
      seekable && seekable.length > 0 ? seekable.end(seekable.length - 1) : null;
    const target =
      edge != null ? Math.max(0, edge - 0.5) : (instance?.liveSyncPosition ?? null);

    if (instance) {
      try {
        // Muat ulang playlist dari tepi agar buffer lama yang tertinggal dibuang.
        instance.startLoad(target ?? -1);
      } catch {
        // abaikan: lanjut ke seek manual
      }
    }
    if (target != null && Number.isFinite(target)) video.currentTime = target;
    video.play().catch(() => undefined);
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
