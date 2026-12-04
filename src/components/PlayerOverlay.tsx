"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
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

function clock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** Keterlambatan siaran dari tepi live, mis. "8 detik" atau "1 menit 12 detik". */
function formatDelay(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe < 60) return `${safe} detik`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return s > 0 ? `${m} menit ${s} detik` : `${m} menit`;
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
  const swipe = useRef<{
    id: number;
    x: number;
    y: number;
    zone: "left" | "mid" | "right";
    done: boolean;
  } | null>(null);
  const suppressClick = useRef(0);
  const swipeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [swipeHint, setSwipeHint] = useState<"up" | "down" | "list" | "guide" | null>(null);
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
  const behind = Math.max(0, time.end - time.position);
  // Saat dijeda, posisi tidak lagi mengikuti siaran, jadi bukan "LIVE" walau
  // jaraknya masih kecil dari tepi live.
  const atLive = isLive && !paused && behind <= LIVE_EDGE;
  const showDelay = isLive && time.end > 0;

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
  const pinned = paused || menuOpen;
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
      if (swipeTimer.current) clearTimeout(swipeTimer.current);
    };
  }, [videoRef]);

  useEffect(() => {
    const onChange = () => {
      const stage = fullscreenTarget();
      const active = Boolean(stage) && document.fullscreenElement === stage;
      fullscreenRef.current = active;
      setFullscreen(active);
      // HP: putar ke landscape saat fullscreen, bebaskan lagi saat keluar.
      const orientation = screen.orientation as
        | (ScreenOrientation & { lock?: (type: string) => Promise<void> })
        | undefined;
      if (active) orientation?.lock?.("landscape")?.catch(() => undefined);
      else orientation?.unlock?.();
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
      // Klik susulan setelah geseran (ganti channel dll.) bukan ketukan.
      if (Date.now() < suppressClick.current) return;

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

      const touch = (event.nativeEvent as globalThis.PointerEvent).pointerType === "touch";
      if (touch && !paused) {
        // Layar sentuh: ketukan menyembunyikan kontrol (play/jeda lewat tombol tengah).
        clearHide();
        setVisible(false);
        return;
      }
      togglePlay();
      wake();
    },
    [visible, paused, wake, clearHide, togglePlay, toggleFullscreen],
  );

  const flashSwipe = useCallback((kind: "up" | "down" | "list" | "guide") => {
    setSwipeHint(kind);
    if (swipeTimer.current) clearTimeout(swipeTimer.current);
    swipeTimer.current = setTimeout(() => setSwipeHint(null), 700);
    navigator.vibrate?.(10);
  }, []);

  /**
   * Gestur geser di area video kosong (hanya layar sentuh):
   * atas/bawah = ganti channel; geser ke kanan dari sisi kiri = daftar channel;
   * geser ke kiri dari sisi kanan = panduan.
   */
  const onSwipeStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" || event.target !== event.currentTarget || menuOpen) {
      swipe.current = null;
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
    swipe.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      zone: ratio < 0.3 ? "left" : ratio > 0.7 ? "right" : "mid",
      done: false,
    };
  };

  const onSwipeMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = swipe.current;
    if (!gesture || gesture.id !== event.pointerId || gesture.done) return;

    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);

    if (ay > 64 && ay > ax * 1.5) {
      const action = dy < 0 ? onChannelNext : onChannelPrev;
      if (action) {
        gesture.done = true;
        action();
        flashSwipe(dy < 0 ? "up" : "down");
      }
    } else if (ax > 72 && ax > ay * 1.5) {
      if (dx > 0 && gesture.zone === "left" && onOpenList) {
        gesture.done = true;
        onOpenList();
        flashSwipe("list");
      } else if (dx < 0 && gesture.zone === "right" && onOpenGuide) {
        gesture.done = true;
        onOpenGuide();
        flashSwipe("guide");
      }
    }

    if (gesture.done) suppressClick.current = Date.now() + 450;
  };

  const onSwipeEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (swipe.current?.id === event.pointerId) swipe.current = null;
  };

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
          changeVolume(Math.round(((current?.muted ? 0 : (current?.volume ?? 1)) - 0.05) * 100) / 100);
          break;
        case "ArrowRight":
          event.preventDefault();
          changeVolume(Math.round(((current?.muted ? 0 : (current?.volume ?? 1)) + 0.05) * 100) / 100);
          break;
        default:
          return;
      }
      wake();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keysEnabled, togglePlay, toggleMute, toggleFullscreen, changeVolume, goLive, wake, videoRef]);

  /* ---------- render ---------- */

  const volumeValue = muted ? 0 : volume;
  const timeLabel = !isLive
    ? `${clock(time.position)} / ${clock(time.duration)}`
    : null;

  return (
    <div
      ref={rootRef}
      className={`pov ${visible ? "is-visible" : ""} ${paused ? "is-paused" : ""}`}
      onClick={onSurfaceClick}
      onPointerMove={(event) => {
        wake();
        onSwipeMove(event);
      }}
      onPointerDown={(event) => {
        wake();
        onSwipeStart(event);
      }}
      onPointerUp={onSwipeEnd}
      onPointerCancel={onSwipeEnd}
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

      {swipeHint && (
        <div className={`pov-swipe pov-swipe-${swipeHint}`} aria-hidden="true">
          {swipeHint === "up" && <IconChevronUp />}
          {swipeHint === "down" && <IconChevronDown />}
          {swipeHint === "list" && <IconList />}
          {swipeHint === "guide" && <IconGrid />}
          <span>
            {swipeHint === "up" && "Channel berikutnya"}
            {swipeHint === "down" && "Channel sebelumnya"}
            {swipeHint === "list" && "Daftar channel"}
            {swipeHint === "guide" && "Panduan"}
          </span>
        </div>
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
                className="pov-btn pov-chan"
                onClick={onChannelNext}
                aria-label="Channel selanjutnya"
                title="Channel selanjutnya (↑)"
              >
                <IconChevronUp />
              </button>
              <button
                type="button"
                className="pov-btn pov-chan"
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

          {!isLive && (
            <span
              className="pov-delay pov-nonlive"
              title="Sumber ini VOD/klip, bukan siaran langsung, jadi tidak ada tepi live untuk disinkronkan"
            >
              Bukan live
            </span>
          )}

          {showDelay && (
            <span className="pov-delay" title="Keterlambatan dari tepi siaran langsung">
              Delay <b>{formatDelay(behind)}</b>
            </span>
          )}

          {isLive ? (
            <button
              type="button"
              className={`pov-live ${atLive ? "at-live" : ""}`}
              onClick={goLive}
              disabled={atLive}
              aria-label={
                atLive ? "Sudah di siaran langsung" : "Ke siaran langsung (benar-benar live)"
              }
              title={
                atLive
                  ? "Sudah di siaran langsung"
                  : paused
                    ? `Lanjutkan & lompat ke siaran langsung (delay ${formatDelay(behind)})`
                    : `Lompat ke siaran langsung (delay ${formatDelay(behind)})`
              }
            >
              <span className="live-dot" />
              LIVE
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
