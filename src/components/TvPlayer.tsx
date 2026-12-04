"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Channel, StreamSourceResponse } from "@/lib/types";
import { typeLabel } from "@/lib/format";
import { pad } from "@/lib/tv";
import DashPlayer from "./DashPlayer";
import HlsPlayer from "./HlsPlayer";
import ChannelLogo from "./ChannelLogo";
import PlayerOverlay, { type PlayerControlsApi } from "./PlayerOverlay";
import type { TrackSection } from "./PlayerTrackMenu";
import { IconDrm, IconRefresh, IconStar } from "./Icons";

interface TvPlayerProps {
  channel: Channel;
  number: number;
  listLabel: string;
  isFavorite: boolean;
  /** Naik tiap kali OSD harus tampil (zapping, tombol I). */
  osdTick: number;
  /** false saat panel/guide/bantuan terbuka. */
  active: boolean;
  onChannelPrev: () => void;
  onChannelNext: () => void;
  onOpenList?: () => void;
  onOpenGuide: () => void;
}

type Status = "loading" | "ready" | "error";

const OSD_DURATION = 4800;

export default function TvPlayer({
  channel,
  number,
  listLabel,
  isFavorite,
  osdTick,
  active,
  onChannelPrev,
  onChannelNext,
  onOpenList,
  onOpenGuide,
}: TvPlayerProps) {
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [stream, setStream] = useState<StreamSourceResponse | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [osdOn, setOsdOn] = useState(true);

  const failedIndexRef = useRef(-1);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const source = channel.sources[index];
  const sourceCount = channel.sources.length;

  const drmType = stream?.drmType ?? "";
  const isDrm =
    Boolean(drmType) ||
    Boolean(stream?.clearKeys && Object.keys(stream.clearKeys).length > 0);
  const drmLabel =
    drmType === "clearkey"
      ? "ClearKey"
      : drmType === "widevine"
        ? "Widevine"
        : drmType === "playready"
          ? "PlayReady"
          : drmType === "fairplay"
            ? "FairPlay"
            : "DRM";

  /* ---------- OSD ---------- */

  const flashOsd = useCallback(() => {
    setOsdOn(true);
    if (osdTimer.current) clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsdOn(false), OSD_DURATION);
  }, []);

  useEffect(() => {
    flashOsd();
    return () => {
      if (osdTimer.current) clearTimeout(osdTimer.current);
    };
  }, [osdTick, flashOsd]);

  /* ---------- ambil sumber stream ---------- */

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
    flashOsd();
    return true;
  }, [channel.sources, index, flashOsd]);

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
        // Sumber ditolak gateway/geo-block: coba sumber berikutnya.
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
      setStatus("loading");
      if (nextIndex === index) {
        setAttempt((value) => value + 1);
      } else {
        setStream(null);
        setIndex(nextIndex);
      }
      flashOsd();
    },
    [index, flashOsd],
  );

  /* ---------- shortcut: S ganti sumber, I info ---------- */

  useEffect(() => {
    if (!active) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === "s" || event.key === "S") {
        if (sourceCount > 1) chooseSource((index + 1) % sourceCount);
        else flashOsd();
      } else if (event.key === "i" || event.key === "I") {
        flashOsd();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, index, sourceCount, chooseSource, flashOsd]);

  /* ---------- kontrol overlay ---------- */

  const sourceSections: TrackSection[] =
    sourceCount > 1
      ? [
          {
            id: "source",
            title: "Sumber",
            choices: channel.sources.map((item) => ({
              key: String(item.index),
              label: `${typeLabel(item.type)} · ${item.label}`,
              active: item.index === index,
            })),
          },
        ]
      : [];

  const renderControls = (api: PlayerControlsApi) => (
    <PlayerOverlay
      {...api}
      keysEnabled={active}
      extraSections={sourceSections}
      onSelectExtra={(_sectionId, key) => chooseSource(Number(key))}
      onChannelPrev={onChannelPrev}
      onChannelNext={onChannelNext}
      onOpenList={onOpenList}
      onOpenGuide={onOpenGuide}
    />
  );

  const engine = stream ? (stream.type === "dash" ? "DASH" : "HLS") : "";
  const osdVisible = active && (osdOn || status !== "ready");

  return (
    <div className="tv-stage">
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
          <span className="stage-logo">
            <ChannelLogo channel={channel} />
          </span>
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
          <div className="stage-error-actions">
            <button type="button" onClick={retry}>
              <IconRefresh />
              Coba lagi
            </button>
            <button type="button" onClick={onChannelNext}>
              Channel selanjutnya
            </button>
          </div>
        </div>
      )}

      <div className={`tv-osd ${osdVisible ? "show" : ""}`} aria-live="polite">
        <span className="tv-osd-num">{pad(number)}</span>
        <span className="tv-osd-logo">
          <ChannelLogo channel={channel} />
        </span>
        <span className="tv-osd-text">
          <b>{channel.name}</b>
          <small>
            {channel.category} · {channel.group}
          </small>
          <span className="tv-osd-chips">
            <span className="tv-chip live">
              <span className="live-dot" />
              LIVE
            </span>
            {engine && <span className="tv-chip">{engine}</span>}
            {isDrm && (
              <span className="tv-chip">
                <IconDrm />
                {drmLabel}
              </span>
            )}
            {sourceCount > 1 && (
              <span className="tv-chip">
                Sumber {index + 1}/{sourceCount}
              </span>
            )}
            {isFavorite && (
              <span className="tv-chip fav">
                <IconStar filled />
                Favorit
              </span>
            )}
            {listLabel !== "Semua" && <span className="tv-chip">Daftar: {listLabel}</span>}
          </span>
          {notice && <span className="tv-osd-notice">{notice}</span>}
        </span>
      </div>
    </div>
  );
}
