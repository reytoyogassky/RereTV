"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Channel, StreamSourceResponse } from "@/lib/types";
import { typeLabel } from "@/lib/format";
import DashPlayer from "./DashPlayer";
import HlsPlayer from "./HlsPlayer";
import PlayerOverlay, { type PlayerControlsApi } from "./PlayerOverlay";
import { IconClose, IconDrm, IconPlay, IconRefresh, IconStar } from "./Icons";

interface PlayerModalProps {
  channel: Channel;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  onClose: () => void;
}

type Status = "loading" | "ready" | "error";

const MAX_CHANNEL_ATTEMPTS = 10;

export default function PlayerModal({
  channel,
  isFavorite,
  onToggleFavorite,
  onClose,
}: PlayerModalProps) {
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [stream, setStream] = useState<StreamSourceResponse | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");

  const failedIndexRef = useRef(-1);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const [fullscreen, setFullscreen] = useState(false);
  const [channelCount, setChannelCount] = useState(1);

  const source = channel.sources[index];
  const sourceCount = channel.sources.length;

  const drmType = stream?.drmType ?? "";
  const isDrm =
    Boolean(drmType) ||
    Boolean(stream?.clearKeys && Object.keys(stream.clearKeys).length > 0);
  const drmLabel =
    drmType === "clearkey"
      ? "DRM ClearKey"
      : drmType === "widevine"
        ? "DRM Widevine"
        : drmType === "playready"
          ? "DRM PlayReady"
          : drmType === "fairplay"
            ? "DRM FairPlay"
            : isDrm
              ? "DRM"
              : "";

  useEffect(() => {
    closeButtonRef.current?.focus();
    setChannelCount(channel.sources.length);
  }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const advanceSource = useCallback((): boolean => {
    if (failedIndexRef.current === index) return false;
    failedIndexRef.current = index;

    const next = channel.sources.findIndex((_item, itemIndex) => itemIndex > index);
    if (next < 0) return false;

    setNotice(`Sumber ${index + 1} gagal. Mencoba sumber ${next + 1}…`);
    setStatus("loading");
    setStream(null);
    setErrorMessage("");
    setIndex(next);
    return true;
  }, [channel.sources, index]);

  useEffect(() => {
    let cancelled = false;
    failedIndexRef.current = -1;
    setStatus("loading");
    setErrorMessage("");
    setStream(null);
    setNotice(source?.type === "dash" ? "Menyiapkan DASH / DRM…" : "");

    fetch(`/api/source?c=${encodeURIComponent(channel.id)}&s=${index}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as StreamSourceResponse;
      })
      .then((payload) => {
        if (cancelled) return;
        setStream(payload);
        setNotice("");
      })
      .catch(() => {
        if (cancelled) return;
        // Jangan berhenti di error: sumber ini mungkin hanya sedang ditolak
        // gateway/geo-block. Lanjut ke sumber berikutnya.
        if (advanceSource()) return;
        setStatus("error");
        setErrorMessage("Gagal menyiapkan sumber stream ini. Coba sumber lain atau muat ulang.");
      });

    return () => {
      cancelled = true;
    };
  }, [channel.id, index, attempt, source?.type, advanceSource]);

  const handleFatal = useCallback(
    (message: string) => {
      if (advanceSource()) return;

      setStatus("error");
      setStream(null);
      setErrorMessage(
        message ||
          "Semua sumber sudah dicoba. Stream mungkin sedang offline atau memblokir proxy.",
      );
    },
    [advanceSource],
  );

  const handleReady = useCallback(() => {
    setStatus("ready");
    setErrorMessage("");
    setNotice("");
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("mozfullscreenchange", handleFullscreenChange);
    document.addEventListener("msfullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("mozfullscreenchange", handleFullscreenChange);
      document.removeEventListener("msfullscreenchange", handleFullscreenChange);
    };
  }, []);

  const retry = useCallback(() => {
    failedIndexRef.current = -1;
    setStatus("loading");
    setErrorMessage("");
    setNotice("");
    setAttempt((value) => value + 1);
  }, []);

  const chooseSource = useCallback(
    (nextIndex: number) => {
      failedIndexRef.current = -1;
      setErrorMessage("");
      setNotice("");
      if (nextIndex === index) {
        setStatus("loading");
        setAttempt((value) => value + 1);
      } else {
        setStatus("loading");
        setStream(null);
        setIndex(nextIndex);
      }
    },
    [index],
  );

  const handleFullscreen = useCallback(() => {
    if (!fullscreen) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen();
    }
    setFullscreen((prev) => !prev);
  }, [fullscreen]);

  const renderControls = (api: PlayerControlsApi) => <PlayerOverlay {...api} />;

  const engineLabel = stream
    ? stream.type === "dash"
      ? "DASH · Shaka Player"
      : "HLS · hls.js"
    : status === "loading"
      ? "Menyiapkan stream…"
      : "Stream";

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        className="player-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-title"
      >
        <div className="player-head">
          <div className="player-ident">
            <div className="player-logo">
              {channel.logo ? (
                <img
                  src={channel.logo}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <span>{channel.name.slice(0, 2).toUpperCase()}</span>
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <p className="player-kicker">
                {channel.category} · {channel.group}
              </p>
              <h2 id="player-title">{channel.name}</h2>
            </div>
          </div>

          <div className="player-tools">
            <button
              ref={closeButtonRef}
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Tutup player"
            >
              <IconClose />
            </button>
            <button
              type="button"
              className={`tool-btn ${fullscreen ? "fullscreen-active" : ""}`}
              onClick={handleFullscreen}
              aria-label={fullscreen ? "Keluar fullscreen" : "Masuk fullscreen"}
            >
              {fullscreen ? <IconClose /> : <IconPlay />}
            </button>
          </div>
        </div>

        {fullscreen && (
          <div className="fullscreen-nav">
            <button
              type="button"
              className="nav-btn prev"
              onClick={() => {
                const nextIndex =
                  channel.sources.findIndex((_item, itemIndex) => itemIndex > index);
                if (nextIndex >= 0) {
                  chooseSource(nextIndex);
                } else {
                  setNotice("Ini channel terakhir dalam playlist.");
                }
              }}
              aria-label="Channel sebelumnya"
            >
              <span>❮</span>
            </button>
            <span className="nav-count">Sumber {index + 1} dari {channelCount}</span>
            <button
              type="button"
              className="nav-btn next"
              onClick={() => {
                const nextIndex =
                  channel.sources.findIndex((_item, itemIndex) => itemIndex > index);
                if (nextIndex >= 0) {
                  chooseSource(nextIndex);
                } else {
                  setNotice("Ini channel terakhir dalam playlist.");
                }
              }}
              aria-label="Channel selanjutnya"
            >
              <span>❯</span>
            </button>
          </div>
        )}

        <div className="player-stage">
          {stream ? (
            stream.type === "dash" ? (
              stream.proxyPrefix ? (
                <DashPlayer
                  src={stream.proxyUrl}
                  proxyPrefix={stream.proxyPrefix}
                  originalUrl={stream.originalUrl}
                  pssh={stream.pssh}
                  clearKeys={stream.clearKeys}
                  drmType={stream.drmType}
                  licenseUrl={stream.licenseUrl}
                  poster={channel.logo}
                  onReady={handleReady}
                  onFatal={handleFatal}
                  renderControls={renderControls}
                />
              ) : (
                <div className="stage-placeholder">
                  <p className="stage-status">Prefiks proxy DASH tidak tersedia.</p>
                </div>
              )
            ) : (
              <HlsPlayer
                src={stream.proxyUrl}
                poster={channel.logo}
                onReady={handleReady}
                onFatal={handleFatal}
                renderControls={renderControls}
              />
            )
          ) : (
            <div className="stage-placeholder">
              {channel.logo ? (
                <img
                  src={channel.logo}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <span className="stage-initials">
                  {channel.name.slice(0, 2).toUpperCase()}
                </span>
              )}
              <span className="stage-status">
                {status === "error" ? (
                  "Stream tidak tersedia"
                ) : (
                  <>
                    <span className="spinner" />
                    {notice || "Menyiapkan stream…"}
                  </>
                )}
              </span>
            </div>
          )}

          {status === "loading" && stream && (
            <div className="stage-overlay">
              <span className="spinner" />
              <span>{notice || "Menghubungkan ke sumber…"}</span>
            </div>
          )}

          {status === "error" && (
            <div className="stage-error">
              <p>{errorMessage}</p>
              <button type="button" onClick={retry}>
                <IconRefresh />
                Coba lagi
              </button>
            </div>
          )}

          <span className="stage-live">
            <span className="live-dot" />
            LIVE
          </span>
        </div>

        <div className="player-meta">
          <div className="engine-row">
            <span className={`engine-badge ${stream?.type === "dash" ? "dash" : ""}`}>
              {engineLabel}
            </span>
            {isDrm && (
              <span className="engine-badge drm">
                <IconDrm />
                {drmLabel}
              </span>
            )}
            <span className="source-pos">
              Sumber {index + 1} dari {sourceCount}
            </span>
            <button type="button" className="mini-btn" onClick={retry}>
              <IconRefresh />
              Muat ulang
            </button>
          </div>
          <p className="player-hint">
            HLS diputar dengan hls.js, DASH/DRM dengan Shaka Player. Jika gambar macet atau
            hitam, pilih sumber lain di bawah.
          </p>
          {drmType === "widevine" && (
            <p className="player-hint">
              Sumber ini memakai Widevine. Gunakan Chrome/Edge terbaru di desktop atau
              Android; jika lisensi ditolak, pilih sumber ClearKey/HLS lain.
            </p>
          )}
        </div>

        <div className="source-panel">
          <div className="source-panel-head">
            <span>Pilih sumber</span>
            <span>{sourceCount} tersedia</span>
          </div>
          <div className="source-scroll">
            {channel.sources.map((item) => (
              <button
                key={item.index}
                type="button"
                className={`source-item ${item.index === index ? "active" : ""}`}
                onClick={() => chooseSource(item.index)}
              >
                <span className={`type-badge ${item.type}`}>{typeLabel(item.type)}</span>
                <span className="source-item-label">{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
