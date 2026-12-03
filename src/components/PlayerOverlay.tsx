"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  IconChevronDown,
  IconChevronUp,
  IconFullscreen,
  IconFullscreenExit,
  IconGrid,
  IconList,
  IconPause,
  IconPip,
  IconPlay,
  IconVolume,
  IconVolumeMute,
} from "./Icons";
import PlayerTrackMenu, { type TrackSection } from "./PlayerTrackMenu";
import { STORAGE, writeJson } from "@/lib/tv";

/** Yang disediakan engine (HLS/DASH) ke layer kontrol. */
export interface PlayerControlsApi {
  videoRef: RefObject<HTMLVideoElement | null>;
  sections: TrackSection[];
  onSelectTrack: (sectionId: string, key: string) => void;
  /** Engine yang tahu stream ini live (lebih akurat daripada menebak dari duration). */
  isLive?: () => boolean;
  /** Lompat ke tepi live lewat engine (hls.js / Shaka) dan sinkronkan ulang buffer. */
  onGoLive?: () => void;
}

interface PlayerOverlayProps extends PlayerControlsApi {
  /** false saat panel channel/guide/bantuan terbuka: shortcut dimatikan. */
  keysEnabled?: boolean;
  extraSections?: TrackSection[];
  onSelectExtra?: (sectionId: string, key: string) => void;
  onChannelPrev?: () => void;
  onChannelNext?: () => void;
  onOpenList?: () => void;
  onOpenGuide?: () => void;
}

interface TimeState {
  position: number;
  start: number;
  end: number;
  duration: number;
}

const HIDE_DELAY = 3200;
/** Saat fullscreen, overlay & kursor disembunyikan setelah 5 detik idle. */
const HIDE_DELAY_FULLSCREEN = 5000;
/** Jarak (detik) dari tepi live yang masih dianggap "LIVE". */
const LIVE_EDGE = 12;
/** Jendela seek minimum (detik) supaya bar geser layak ditampilkan. */
const MIN_DVR_WINDOW = 15;

function clock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

function readTime(video: HTMLVideoElement): TimeState {
  const { seekable } = video;
  const hasRange = seekable && seekable.length > 0;
  const start = hasRange ? seekable.start(0) : 0;
  const end = hasRange ? seekable.end(seekable.length - 1) : 0;
  return {
    position: video.currentTime || 0,
    start,
    end,
    duration: video.duration,
  };
}

/**
 * Overlay kontrol custom: play/pause, volume, geser waktu (DVR),
 * tombol LIVE, PiP, fullscreen, dan menu kualitas/audio/subtitle.
 * Muncul saat disentuh/digerakkan, hilang otomatis saat idle.
 */
export default function PlayerOverlay({
  videoRef,
  sections,
  onSelectTrack,
  isLive: engineLive,
  onGoLive,
  keysEnabled = true,
  extraSections,
  onSelectExtra,
  onChannelPrev,
  onChannelNext,
  onOpenList,
  onOpenGuide,
}: PlayerOverlayProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef(0);
  const fullscreenRef = useRef(false);
  const mountedAt = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [buffering, setBuffering] = useState(false);
  const [time, setTime] = useState<TimeState>({
    position: 0,
    start: 0,
    end: 0,
    duration: NaN,
  });
  const [scrub, setScrub] = useState<number | null>(null);
  const [visible, setVisible] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [volumeToast, setVolumeToast] = useState(false);

  const allSections = extraSections?.length ? [...sections, ...extraSections] : sections;
  const selectAny = (sectionId: string, key: string) => {
    if (extraSections?.some((section) => section.id === sectionId)) {
      onSelectExtra?.(sectionId, key);
    } else {
      onSelectTrack(sectionId, key);
    }
  };

  const isLive =
    !Number.isFinite(time.duration) || time.duration > 43_200 || Boolean(engineLive?.());
  const windowLen = Math.max(0, time.end - time.start);
  const canSeek = isLive ? windowLen > MIN_DVR_WINDOW : Number.isFinite(time.duration);
  const behind = Math.max(0, time.end - time.position);
  // Saat dijeda, posisi tidak lagi mengikuti siaran, jadi bukan "LIVE" walau
  // jaraknya masih kecil dari tepi live.
  const atLive = isLive && !paused && behind <= LIVE_EDGE;

  const rangeStart = isLive ? time.start : 0;
  const rangeLen = isLive ? windowLen : Number.isFinite(time.duration) ? time.duration : 0;
  const progress =
    rangeLen > 0 ? Math.min(1, Math.max(0, (time.position - rangeStart) / rangeLen)) : 0;
  const shown = scrub ?? progress;

  /* ---------- tampil / sembunyi ---------- */

  const clearHide = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const wake = useCallback(() => {
    setVisible(true);
    clearHide();
    hideTimer.current = setTimeout(
      () => setVisible(false),
      fullscreenRef.current ? HIDE_DELAY_FULLSCREEN : HIDE_DELAY,
    );
  }, [clearHide]);

  // Selama video dijeda atau menu terbuka, overlay tidak boleh hilang.
  const pinned = paused || menuOpen || scrub !== null;
  useEffect(() => {
    if (pinned) {
      clearHide();
      setVisible(true);
    } else {
      wake();
    }
    return clearHide;
  }, [pinned, wake, clearHide]);

  /* ---------- sinkron dengan elemen <video> ---------- */

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncPlayState = () => {
      setPaused(video.paused);
      setBuffering(!video.paused && video.readyState < 3);
    };
    const syncVolume = () => {
      const auto = video.dataset.autoMuted === "1" && video.muted;
      setMuted(video.muted || video.volume === 0);
      setVolume(video.volume);
      setAutoMuted(auto);

      if (!auto && Date.now() - mountedAt.current > 700) {
        writeJson(STORAGE.volume, { v: video.volume, m: video.muted });
        setVolumeToast(true);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setVolumeToast(false), 1500);
      }
    };
    const syncTime = () => setTime(readTime(video));
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => {
      setBuffering(false);
      setPaused(false);
    };

    // timeupdate berhenti saat dijeda, padahal tepi live terus maju.
    const ticker = setInterval(syncTime, 1000);

    const events: Array<[string, () => void]> = [
      ["play", syncPlayState],
      ["pause", syncPlayState],
      ["playing", onPlaying],
      ["waiting", onWaiting],
      ["canplay", syncPlayState],
      ["emptied", syncPlayState],
      ["volumechange", syncVolume],
      ["timeupdate", syncTime],
      ["progress", syncTime],
      ["seeked", syncTime],
      ["loadedmetadata", syncTime],
      ["durationchange", syncTime],
    ];
    for (const [name, handler] of events) video.addEventListener(name, handler);

    // Pulihkan volume terakhir (video baru dibuat tiap ganti channel/sumber).
    mountedAt.current = Date.now();
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE.volume) ?? "null") as {
        v?: number;
        m?: boolean;
      } | null;
      if (saved && typeof saved.v === "number") {
        video.volume = Math.min(1, Math.max(0, saved.v));
        video.muted = Boolean(saved.m);
      }
    } catch {
      // abaikan
    }

    syncPlayState();
    syncVolume();
    syncTime();
    setPipSupported(
      typeof document !== "undefined" &&
        "pictureInPictureEnabled" in document &&
        Boolean(document.pictureInPictureEnabled),
    );

    return () => {
      clearInterval(ticker);
      for (const [name, handler] of events) video.removeEventListener(name, handler);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [videoRef]);

  useEffect(() => {
    const onChange = () => {
      const stage = fullscreenTarget();
      const active = Boolean(stage) && document.fullscreenElement === stage;
      fullscreenRef.current = active;
      setFullscreen(active);
      // Mulai ulang timer dengan jeda yang sesuai mode.
      wake();
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, [wake]);

  /** Seluruh layar TV (supaya panel & OSD ikut tampil saat fullscreen). */
  function fullscreenTarget(): Element | null {
    const root = rootRef.current;
    return root?.closest("[data-fs-root]") ?? root?.closest(".player-stage") ?? null;
  }

  /* ---------- aksi ---------- */

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }, [videoRef]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    delete video.dataset.autoMuted;
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) video.volume = 0.6;
    } else {
      video.muted = true;
    }
  }, [videoRef]);

  const changeVolume = useCallback(
    (value: number) => {
      const video = videoRef.current;
      if (!video) return;
      delete video.dataset.autoMuted;
      video.volume = Math.min(1, Math.max(0, value));
      video.muted = value <= 0;
    },
    [videoRef],
  );

  const seekTo = useCallback(
    (fraction: number) => {
      const video = videoRef.current;
      if (!video) return;
      const current = readTime(video);
      const live = !Number.isFinite(current.duration) || current.duration > 43_200;
      const from = live ? current.start : 0;
      const length = live ? current.end - current.start : current.duration;
      if (!Number.isFinite(length) || length <= 0) return;
      video.currentTime = from + length * Math.min(1, Math.max(0, fraction));
    },
    [videoRef],
  );

  const skip = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const current = readTime(video);
      const live = !Number.isFinite(current.duration) || current.duration > 43_200;
      const min = live ? current.start : 0;
      const max = live ? current.end : current.duration;
      if (!Number.isFinite(max) || max <= min) return;
      video.currentTime = Math.min(max, Math.max(min, video.currentTime + delta));
    },
    [videoRef],
  );

  const goLive = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (onGoLive) {
      // Engine memuat ulang segmen dari tepi live (penting setelah jeda lama).
      onGoLive();
    } else {
      const { end } = readTime(video);
      if (end > 0) video.currentTime = Math.max(0, end - 1.5);
    }
    video.play().catch(() => undefined);
    setTime(readTime(video));
  }, [videoRef, onGoLive]);

  const togglePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // PiP ditolak browser; abaikan.
    }
  }, [videoRef]);

  const toggleFullscreen = useCallback(async () => {
    const stage = fullscreenTarget() as
      | (HTMLElement & { webkitRequestFullscreen?: () => void })
      | null;
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!stage) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stage.requestFullscreen) {
        await stage.requestFullscreen();
      } else if (stage.webkitRequestFullscreen) {
        stage.webkitRequestFullscreen();
      } else {
        // iOS Safari: hanya <video> yang bisa fullscreen.
        video?.webkitEnterFullscreen?.();
      }
    } catch {
      video?.webkitEnterFullscreen?.();
    }
  }, [videoRef]);

  /* ---------- gestur ---------- */

  const onSurfaceClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return;
      const now = Date.now();
      if (now - lastTap.current < 280) {
        lastTap.current = 0;
        void toggleFullscreen();
        return;
      }
      lastTap.current = now;

      // Sentuhan pertama saat kontrol tersembunyi hanya memunculkannya.
      if (!visible) {
        wake();
        return;
      }
      togglePlay();
      wake();
    },
    [visible, wake, togglePlay, toggleFullscreen],
  );

  /* ---------- shortcut keyboard ---------- */

  useEffect(() => {
    if (!keysEnabled) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const onButton = target?.tagName === "BUTTON";
      const current = videoRef.current;
      switch (event.key) {
        case " ":
          if (onButton) return;
          event.preventDefault();
          togglePlay();
          break;
        case "k":
        case "K":
          togglePlay();
          break;
        case "m":
        case "M":
          toggleMute();
          break;
        case "f":
        case "F":
          void toggleFullscreen();
          break;
        case "l":
        case "L":
          goLive();
          break;
        case "ArrowLeft":
          event.preventDefault();
          if (event.shiftKey) skip(-10);
          else changeVolume(Math.round(((current?.muted ? 0 : (current?.volume ?? 1)) - 0.05) * 100) / 100);
          break;
        case "ArrowRight":
          event.preventDefault();
          if (event.shiftKey) skip(10);
          else changeVolume(Math.round(((current?.muted ? 0 : (current?.volume ?? 1)) + 0.05) * 100) / 100);
          break;
        default:
          return;
      }
      wake();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keysEnabled, togglePlay, toggleMute, toggleFullscreen, skip, changeVolume, goLive, wake, videoRef]);

  /* ---------- render ---------- */

  const volumeValue = muted ? 0 : volume;
  const timeLabel = isLive
    ? atLive
      ? null
      : `-${clock(behind)}`
    : `${clock(time.position)} / ${clock(time.duration)}`;

  return (
    <div
      ref={rootRef}
      className={`pov ${visible ? "is-visible" : ""} ${paused ? "is-paused" : ""}`}
      onClick={onSurfaceClick}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <div className={`pov-volume-toast ${volumeToast ? "show" : ""}`} aria-hidden="true">
        {volumeValue === 0 ? <IconVolumeMute /> : <IconVolume />}
        <span className="pov-volume-bar">
          <span style={{ width: `${volumeValue * 100}%` }} />
        </span>
        <b>{Math.round(volumeValue * 100)}</b>
      </div>

      {autoMuted && (
        <button
          type="button"
          className="pov-automute"
          onClick={(event) => {
            event.stopPropagation();
            toggleMute();
          }}
        >
          <IconVolumeMute />
          Suara dimatikan browser · tekan M atau klik untuk menyalakan
        </button>
      )}

      {buffering && !paused && (
        <div className="pov-buffer" aria-live="polite">
          <span className="spinner" />
        </div>
      )}

      <button
        type="button"
        className={`pov-center ${paused ? "show" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          togglePlay();
        }}
        aria-label={paused ? "Putar" : "Jeda"}
        tabIndex={paused ? 0 : -1}
      >
        {paused ? <IconPlay /> : <IconPause />}
      </button>

      <div className="pov-dock" onClick={(event) => event.stopPropagation()}>
        {canSeek && (
          <input
            type="range"
            className="pov-range pov-seek"
            min={0}
            max={1000}
            step={1}
            value={Math.round(shown * 1000)}
            style={{ ["--p" as string]: `${shown * 100}%` }}
            aria-label="Geser waktu"
            onChange={(event) => {
              const fraction = Number(event.target.value) / 1000;
              setScrub(fraction);
              seekTo(fraction);
            }}
            onPointerUp={() => setScrub(null)}
            onKeyUp={() => setScrub(null)}
            onBlur={() => setScrub(null)}
          />
        )}

        <div className="pov-row">
          <button
            type="button"
            className="pov-btn"
            onClick={togglePlay}
            aria-label={paused ? "Putar" : "Jeda"}
            title={paused ? "Putar (K)" : "Jeda (K)"}
          >
            {paused ? <IconPlay /> : <IconPause />}
          </button>

          {onChannelNext && onChannelPrev && (
            <>
              <button
                type="button"
                className="pov-btn"
                onClick={onChannelNext}
                aria-label="Channel selanjutnya"
                title="Channel selanjutnya (↑)"
              >
                <IconChevronUp />
              </button>
              <button
                type="button"
                className="pov-btn"
                onClick={onChannelPrev}
                aria-label="Channel sebelumnya"
                title="Channel sebelumnya (↓)"
              >
                <IconChevronDown />
              </button>
            </>
          )}

          <div className="pov-volume">
            <button
              type="button"
              className="pov-btn"
              onClick={toggleMute}
              aria-label={volumeValue === 0 ? "Aktifkan suara" : "Bisukan"}
              title={volumeValue === 0 ? "Aktifkan suara (M)" : "Bisukan (M)"}
            >
              {volumeValue === 0 ? <IconVolumeMute /> : <IconVolume />}
            </button>
            <input
              type="range"
              className="pov-range pov-vol"
              min={0}
              max={100}
              step={1}
              value={Math.round(volumeValue * 100)}
              style={{ ["--p" as string]: `${volumeValue * 100}%` }}
              aria-label="Volume"
              onChange={(event) => changeVolume(Number(event.target.value) / 100)}
            />
          </div>

          {timeLabel && <span className="pov-time">{timeLabel}</span>}

          {isLive ? (
            <button
              type="button"
              className={`pov-live ${atLive ? "at-live" : ""}`}
              onClick={goLive}
              disabled={atLive}
              aria-label={atLive ? "Sedang menonton langsung" : "Sinkronkan ke siaran langsung"}
              title={
                atLive
                  ? "Sedang menonton langsung"
                  : paused
                    ? "Lanjutkan & sinkronkan ke siaran langsung"
                    : "Kembali ke siaran langsung"
              }
            >
              <span className="live-dot" />
              {atLive ? "LIVE" : "Ke LIVE"}
            </button>
          ) : null}

          <span className="pov-spacer" />

          <PlayerTrackMenu
            sections={allSections}
            onSelect={selectAny}
            onOpenChange={setMenuOpen}
          />

          {onOpenList && (
            <button
              type="button"
              className="pov-btn"
              onClick={onOpenList}
              aria-label="Daftar channel"
              title="Daftar channel (Enter)"
            >
              <IconList />
            </button>
          )}
          {onOpenGuide && (
            <button
              type="button"
              className="pov-btn"
              onClick={onOpenGuide}
              aria-label="Panduan channel"
              title="Panduan channel (G)"
            >
              <IconGrid />
            </button>
          )}

          {pipSupported && (
            <button
              type="button"
              className="pov-btn pov-pip"
              onClick={() => void togglePip()}
              aria-label="Picture in Picture"
              title="Picture in Picture"
            >
              <IconPip />
            </button>
          )}

          <button
            type="button"
            className="pov-btn"
            onClick={() => void toggleFullscreen()}
            aria-label={fullscreen ? "Keluar fullscreen" : "Layar penuh"}
            title={fullscreen ? "Keluar fullscreen (F)" : "Layar penuh (F)"}
          >
            {fullscreen ? <IconFullscreenExit /> : <IconFullscreen />}
          </button>
        </div>
      </div>
    </div>
  );
}
