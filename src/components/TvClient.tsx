"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Channel, ChannelsPayload } from "@/lib/types";
import {
  STORAGE,
  TAB_ALL,
  TAB_CAT_PREFIX,
  TAB_FAV,
  TAB_RECENT,
  filterByTab,
  pad,
  readStringList,
  writeJson,
  type ListTab,
} from "@/lib/tv";
import { useMediaQuery } from "@/lib/useMediaQuery";
import ChannelPanel from "./ChannelPanel";
import GuideOverlay from "./GuideOverlay";
import HelpOverlay from "./HelpOverlay";
import { MobileNav, MobileNowBar, type MobileTab } from "./MobileNav";
import TvPlayer from "./TvPlayer";
import { IconRefresh, IconSignal } from "./Icons";

interface TvClientProps {
  initialData: ChannelsPayload | null;
  initialError: string;
}

type Panel = "none" | "list" | "guide" | "help";

export default function TvClient({ initialData, initialError }: TvClientProps) {
  const [data, setData] = useState<ChannelsPayload | null>(initialData);
  const [error, setError] = useState(initialError);
  const [refreshing, setRefreshing] = useState(false);

  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [storageReady, setStorageReady] = useState(false);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [prevId, setPrevId] = useState<string | null>(null);
  const [tabId, setTabId] = useState(TAB_ALL);
  const [panel, setPanel] = useState<Panel>("none");
  const [searchOnOpen, setSearchOnOpen] = useState(false);
  const [osdTick, setOsdTick] = useState(0);
  const [searchTick, setSearchTick] = useState(0);

  // HP potret: video di atas, daftar channel + navigasi bawah menempel di bawahnya.
  const docked = useMediaQuery("(max-width: 900px) and (orientation: portrait)");
  const dockedRef = useRef(false);
  dockedRef.current = docked;

  const [buffer, setBuffer] = useState("");
  const [toast, setToast] = useState("");

  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;
  const bufferRef = useRef("");
  const bufferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const channels = useMemo(() => data?.channels ?? [], [data]);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const numberMap = useMemo(() => {
    const map = new Map<string, number>();
    channels.forEach((channel, index) => map.set(channel.id, index + 1));
    return map;
  }, [channels]);
  const numberOf = useCallback((id: string) => numberMap.get(id) ?? 0, [numberMap]);

  const active = useMemo(
    () => channels.find((channel) => channel.id === activeId) ?? null,
    [channels, activeId],
  );

  /* ---------- storage ---------- */

  useEffect(() => {
    setFavorites(readStringList(STORAGE.favorites, STORAGE.legacyFavorites));
    setRecent(readStringList(STORAGE.recent, STORAGE.legacyRecent));
    setStorageReady(true);
  }, []);

  useEffect(() => {
    if (storageReady) writeJson(STORAGE.favorites, favorites);
  }, [favorites, storageReady]);

  useEffect(() => {
    if (storageReady) writeJson(STORAGE.recent, recent);
  }, [recent, storageReady]);

  // Buka app langsung di channel terakhir.
  useEffect(() => {
    if (!storageReady || channels.length === 0) return;
    if (activeId && channels.some((channel) => channel.id === activeId)) return;

    const last = recent.find((id) => channels.some((channel) => channel.id === id));
    setActiveId(last ?? channels[0].id);
  }, [storageReady, channels, activeId, recent]);

  /* ---------- toast & hint ---------- */

  const notify = useCallback((text: string, duration = 2400) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), duration);
  }, []);

  useEffect(() => {
    if (!storageReady || !active) return;
    try {
      if (localStorage.getItem(STORAGE.hint)) return;
      localStorage.setItem(STORAGE.hint, "1");
    } catch {
      return;
    }
    const touch = window.matchMedia("(hover: none)").matches;
    notify(
      touch
        ? "Geser atas/bawah di video untuk ganti channel · ketuk dua kali untuk layar penuh"
        : "Tekan Enter untuk daftar channel · H untuk bantuan keyboard",
      7000,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageReady, Boolean(active)]);

  /* ---------- daftar (tab) ---------- */

  const tabs = useMemo<ListTab[]>(() => {
    const counts = new Map<string, number>();
    for (const channel of channels) {
      counts.set(channel.category, (counts.get(channel.category) ?? 0) + 1);
    }
    const categories = (data?.categories ?? []).map((item) => ({
      id: `${TAB_CAT_PREFIX}${item.name}`,
      label: item.name,
      count: counts.get(item.name) ?? item.count,
    }));
    const recentCount = recent.filter((id) => numberMap.has(id)).length;

    return [
      { id: TAB_ALL, label: "Semua", count: channels.length },
      {
        id: TAB_FAV,
        label: "Favorit",
        count: favorites.filter((id) => numberMap.has(id)).length,
      },
      ...(recentCount > 0 ? [{ id: TAB_RECENT, label: "Terakhir", count: recentCount }] : []),
      ...categories,
    ];
  }, [channels, data, favorites, recent, numberMap]);

  // Tab yang hilang (mis. kategori berubah setelah refresh) → kembali ke Semua.
  useEffect(() => {
    if (!tabs.some((tab) => tab.id === tabId)) setTabId(TAB_ALL);
  }, [tabs, tabId]);

  const tabChannels = useMemo(
    () => filterByTab(channels, tabId, favoriteSet, recent),
    [channels, tabId, favoriteSet, recent],
  );
  const listLabel = tabs.find((tab) => tab.id === tabId)?.label ?? "Semua";

  /* ---------- aksi ---------- */

  const tune = useCallback((channel: Channel) => {
    setPanel("none");
    setOsdTick((value) => value + 1);
    if (channel.id === activeIdRef.current) return;

    setPrevId(activeIdRef.current);
    setActiveId(channel.id);
    setRecent((current) =>
      [channel.id, ...current.filter((item) => item !== channel.id)].slice(0, 12),
    );
  }, []);

  const zap = useCallback(
    (delta: number) => {
      let list = tabChannels;
      if (list.length === 0) {
        list = channels;
        if (tabId !== TAB_ALL) notify(`Daftar “${listLabel}” kosong, memakai semua channel`);
      }
      if (list.length === 0) return;

      const at = list.findIndex((channel) => channel.id === activeIdRef.current);
      const next =
        at < 0
          ? delta > 0
            ? 0
            : list.length - 1
          : (at + delta + list.length) % list.length;
      tune(list[next]);
    },
    [tabChannels, channels, tabId, listLabel, notify, tune],
  );

  const recall = useCallback(() => {
    const previous = channels.find((channel) => channel.id === prevId);
    if (previous) tune(previous);
    else notify("Belum ada channel sebelumnya");
  }, [channels, prevId, tune, notify]);

  const toggleFavorite = useCallback(
    (id: string) => {
      const name = channels.find((channel) => channel.id === id)?.name ?? "Channel";
      setFavorites((current) => {
        const exists = current.includes(id);
        notify(exists ? `Dihapus dari favorit: ${name}` : `★ Ditambahkan ke favorit: ${name}`);
        return exists ? current.filter((item) => item !== id) : [id, ...current];
      });
    },
    [channels, notify],
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/channels?refresh=1", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as ChannelsPayload;
      setData(payload);
      setError("");
      notify(`Playlist diperbarui · ${payload.total} channel`);
    } catch {
      setError("Gagal memperbarui playlist. Menampilkan data terakhir jika tersedia.");
      notify("Gagal memperbarui playlist");
    } finally {
      setRefreshing(false);
    }
  }, [notify]);

  const openList = useCallback((withSearch = false) => {
    // Mode HP: daftar sudah tampil permanen, cukup fokus ke kolom cari.
    if (dockedRef.current) {
      if (withSearch) setSearchTick((value) => value + 1);
      return;
    }
    setSearchOnOpen(withSearch);
    setPanel("list");
  }, []);

  const openGuide = useCallback(() => {
    setSearchOnOpen(false);
    setPanel("guide");
  }, []);

  const closePanel = useCallback(() => setPanel("none"), []);

  // Rotasi dari landscape (panel overlay terbuka) ke potret: tutup overlay-nya.
  useEffect(() => {
    if (docked && panel === "list") setPanel("none");
  }, [docked, panel]);

  const onMobileTab = useCallback(
    (tab: MobileTab) => {
      if (tab === "guide") {
        openGuide();
        return;
      }
      setPanel((current) => (current === "guide" ? "none" : current));
      if (tab === "fav") setTabId(TAB_FAV);
      else if (tab === "list") setTabId((current) => (current === TAB_FAV ? TAB_ALL : current));
      else setSearchTick((value) => value + 1);
    },
    [openGuide],
  );

  /* ---------- input nomor channel ---------- */

  const clearBuffer = useCallback(() => {
    if (bufferTimer.current) clearTimeout(bufferTimer.current);
    bufferTimer.current = null;
    bufferRef.current = "";
    setBuffer("");
  }, []);

  const commitBuffer = useCallback(() => {
    const value = parseInt(bufferRef.current, 10);
    clearBuffer();
    if (!Number.isFinite(value) || value <= 0) return;

    const channel = channels[value - 1];
    if (channel) tune(channel);
    else notify(`Channel ${pad(value)} tidak tersedia`);
  }, [channels, tune, notify, clearBuffer]);

  const commitRef = useRef(commitBuffer);
  commitRef.current = commitBuffer;

  const pushDigit = useCallback((digit: string) => {
    const maxLen = Math.max(1, String(channelsLengthRef.current).length);
    const next = bufferRef.current.length >= maxLen ? digit : bufferRef.current + digit;
    bufferRef.current = next;
    setBuffer(next);

    if (bufferTimer.current) clearTimeout(bufferTimer.current);
    bufferTimer.current = setTimeout(() => commitRef.current(), next.length >= maxLen ? 550 : 1800);
  }, []);

  const channelsLengthRef = useRef(0);
  channelsLengthRef.current = channels.length;

  useEffect(
    () => () => {
      if (bufferTimer.current) clearTimeout(bufferTimer.current);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  /* ---------- keyboard global ---------- */

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const key = event.key;

      if (panel === "help") {
        if (key === "Escape" || key === "h" || key === "H" || key === "?" || key === "Enter") {
          event.preventDefault();
          setPanel("none");
        }
        return;
      }

      if (key === "Escape") {
        if (bufferRef.current) {
          event.preventDefault();
          clearBuffer();
        } else if (panel !== "none") {
          event.preventDefault();
          setPanel("none");
        }
        return;
      }

      if (/^[0-9]$/.test(key)) {
        event.preventDefault();
        pushDigit(key);
        return;
      }
      if (bufferRef.current) {
        if (key === "Enter") {
          event.preventDefault();
          commitBuffer();
          return;
        }
        if (key === "Backspace") {
          event.preventDefault();
          const next = bufferRef.current.slice(0, -1);
          bufferRef.current = next;
          setBuffer(next);
          if (!next) clearBuffer();
          return;
        }
      }

      if (key === "h" || key === "H" || key === "?") {
        event.preventDefault();
        setPanel("help");
        return;
      }
      if (key === "g" || key === "G") {
        event.preventDefault();
        if (panel === "guide") setPanel("none");
        else openGuide();
        return;
      }
      if (key === "r" || key === "R") {
        event.preventDefault();
        if (!refreshing) void refresh();
        return;
      }

      // Saat list/guide terbuka, navigasi ditangani komponennya sendiri.
      if (panel !== "none") return;

      switch (key) {
        case "ArrowUp":
        case "PageUp":
        case "ChannelUp":
          event.preventDefault();
          zap(1);
          break;
        case "ArrowDown":
        case "PageDown":
        case "ChannelDown":
          event.preventDefault();
          zap(-1);
          break;
        case "Enter":
          event.preventDefault();
          openList(false);
          break;
        case "/":
          event.preventDefault();
          openList(true);
          break;
        case "b":
        case "B":
        case "Backspace":
          event.preventDefault();
          recall();
          break;
        case "v":
        case "V":
        case "*":
          event.preventDefault();
          if (activeIdRef.current) toggleFavorite(activeIdRef.current);
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    panel,
    refreshing,
    zap,
    recall,
    toggleFavorite,
    refresh,
    openList,
    openGuide,
    pushDigit,
    commitBuffer,
    clearBuffer,
  ]);

  /* ---------- render ---------- */

  const previewChannel = buffer ? channels[parseInt(buffer, 10) - 1] : undefined;

  const listProps = {
    tabs,
    tabId,
    onTab: setTabId,
    channels: tabChannels,
    numberOf,
    favoriteSet,
    activeId,
    onTune: tune,
    onToggleFavorite: toggleFavorite,
    onClose: closePanel,
    autoFocusSearch: searchOnOpen,
  };

  return (
    <div className={`tv ${docked ? "is-docked" : ""}`} data-fs-root>
      <div className="tv-backdrop" aria-hidden="true" />

      {active ? (
        <TvPlayer
          key={active.id}
          channel={active}
          number={numberOf(active.id)}
          listLabel={listLabel}
          isFavorite={favoriteSet.has(active.id)}
          osdTick={osdTick}
          active={panel === "none"}
          onChannelPrev={() => zap(-1)}
          onChannelNext={() => zap(1)}
          onOpenList={docked ? undefined : () => openList(false)}
          onOpenGuide={openGuide}
        />
      ) : (
        <div className="tv-splash">
          {channels.length === 0 && error ? (
            <>
              <div className="tv-splash-icon">
                <IconSignal />
              </div>
              <h1>RereTv</h1>
              <p>{error}</p>
              <button
                type="button"
                className="tv-btn"
                onClick={() => void refresh()}
                disabled={refreshing}
              >
                <IconRefresh />
                {refreshing ? "Memuat…" : "Coba lagi"}
              </button>
            </>
          ) : (
            <>
              <h1>
                Rere<span>Tv</span>
              </h1>
              <p className="tv-splash-load">
                <span className="spinner" />
                {channels.length === 0 && data ? "Playlist kosong." : "Menyiapkan siaran…"}
              </p>
            </>
          )}
        </div>
      )}

      {buffer && (
        <div className="tv-number" role="status" aria-live="polite">
          <span className="tv-number-digits">{buffer.padEnd(String(Math.max(1, channels.length)).length, "–")}</span>
          <span className="tv-number-name">
            {previewChannel
              ? previewChannel.name
              : buffer.length >= String(Math.max(1, channels.length)).length
                ? "Tidak tersedia"
                : "Tekan Enter untuk pindah"}
          </span>
        </div>
      )}

      <div className={`tv-toast ${toast ? "show" : ""}`} role="status" aria-live="polite">
        {toast}
      </div>

      {docked && active && (
        <MobileNowBar
          channel={active}
          number={numberOf(active.id)}
          isFavorite={favoriteSet.has(active.id)}
          onPrev={() => zap(-1)}
          onNext={() => zap(1)}
          onToggleFavorite={() => toggleFavorite(active.id)}
        />
      )}

      {docked && (
        <ChannelPanel
          {...listProps}
          docked
          focusSearchTick={searchTick}
          onSwitch={openGuide}
        />
      )}

      {docked && (
        <MobileNav
          current={panel === "guide" ? "guide" : tabId === TAB_FAV ? "fav" : "list"}
          favoriteCount={favorites.filter((id) => numberMap.has(id)).length}
          onSelect={onMobileTab}
        />
      )}

      {panel === "list" && !docked && <ChannelPanel {...listProps} onSwitch={openGuide} />}
      {panel === "guide" && <GuideOverlay {...listProps} onSwitch={() => openList(false)} />}
      {panel === "help" && <HelpOverlay onClose={closePanel} />}
    </div>
  );
}
