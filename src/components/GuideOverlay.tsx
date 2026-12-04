"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { matchesQuery, pad } from "@/lib/tv";
import { useSwipe } from "@/lib/useSwipe";
import ChannelLogo from "./ChannelLogo";
import ChannelTabs from "./ChannelTabs";
import { IconDrm, IconList, IconSearch, IconStar } from "./Icons";
import type { ListViewProps } from "./ChannelPanel";

/**
 * Panduan channel layar penuh (tombol G): grid semua channel.
 * Panah bergerak 2D, PageUp/PageDown ganti daftar, Enter putar.
 */
export default function GuideOverlay({
  tabs,
  tabId,
  onTab,
  channels,
  numberOf,
  favoriteSet,
  activeId,
  onTune,
  onToggleFavorite,
  onClose,
  onSwitch,
  autoFocusSearch,
}: ListViewProps) {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const colsRef = useRef(1);
  const firstScroll = useRef(true);

  const visible = useMemo(
    () => channels.filter((channel) => matchesQuery(channel, query)),
    [channels, query],
  );
  const playingChannel = channels.find((channel) => channel.id === activeId);

  const swipe = useSwipe({
    ignoreSelector: ".tv-tabs, input",
    onLeft: () => stepTab(1),
    onRight: () => stepTab(-1),
  });
  function stepTab(delta: number) {
    const at = tabs.findIndex((tab) => tab.id === tabId);
    const next = tabs[at + delta];
    if (next) onTab(next.id);
  }

  useEffect(() => {
    const at = visible.findIndex((channel) => channel.id === activeId);
    setHighlight(at >= 0 ? at : 0);
    firstScroll.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, query]);

  useEffect(() => {
    if (autoFocusSearch) searchRef.current?.focus();
  }, [autoFocusSearch]);

  // Jumlah kolom grid (untuk navigasi atas/bawah).
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const count = getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
      colsRef.current = Math.max(1, count);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-i="${highlight}"]`);
    el?.scrollIntoView({ block: firstScroll.current ? "center" : "nearest" });
    firstScroll.current = false;
  }, [highlight, visible]);

  const stateRef = useRef({ visible, highlight, tabs, tabId });
  stateRef.current = { visible, highlight, tabs, tabId };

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

      const { visible: list, highlight: current, tabs: allTabs, tabId: currentTab } =
        stateRef.current;
      const last = Math.max(0, list.length - 1);
      const cols = colsRef.current;
      const shiftTab = (delta: number) => {
        const at = allTabs.findIndex((tab) => tab.id === currentTab);
        const next = allTabs[(at + delta + allTabs.length) % allTabs.length];
        if (next) onTab(next.id);
      };

      switch (event.key) {
        case "ArrowRight":
          setHighlight(Math.min(last, current + 1));
          break;
        case "ArrowLeft":
          setHighlight(Math.max(0, current - 1));
          break;
        case "ArrowDown":
          setHighlight(Math.min(last, current + cols));
          break;
        case "ArrowUp":
          setHighlight(Math.max(0, current - cols));
          break;
        case "Home":
          setHighlight(0);
          break;
        case "End":
          setHighlight(last);
          break;
        case "PageDown":
          shiftTab(1);
          break;
        case "PageUp":
          shiftTab(-1);
          break;
        case "Tab":
          shiftTab(event.shiftKey ? -1 : 1);
          break;
        case "Enter": {
          const channel = list[current];
          if (channel) onTune(channel);
          break;
        }
        case "/":
          searchRef.current?.focus();
          break;
        case "v":
        case "V":
        case "*": {
          const channel = list[current];
          if (channel) onToggleFavorite(channel.id);
          break;
        }
        default:
          return;
      }
      event.preventDefault();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onTab, onTune, onToggleFavorite]);

  return (
    <section
      {...swipe}
      className="tv-guide"
      role="dialog"
      aria-modal="true"
      aria-label="Panduan channel"
    >
      <header className="tv-guide-head">
        <div className="tv-guide-title">
          <p className="tv-kicker">RereTv</p>
          <h2>Panduan Channel</h2>
        </div>

        {playingChannel && (
          <div className="tv-nowplaying">
            <span className="live-dot" />
            <span>
              Sedang diputar · <b>{pad(numberOf(playingChannel.id))} {playingChannel.name}</b>
            </span>
          </div>
        )}

        <div className="tv-guide-tools">
          <div className="tv-search">
            <IconSearch />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  if (query) setQuery("");
                  else searchRef.current?.blur();
                } else if (event.key === "ArrowDown" || event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  searchRef.current?.blur();
                }
              }}
              placeholder="Cari…  ( / )"
              aria-label="Cari channel"
              spellCheck={false}
            />
          </div>
          <button type="button" className="tv-iconbtn" onClick={onSwitch} title="Daftar (Enter)">
            <IconList />
          </button>
          <button type="button" className="tv-iconbtn" onClick={onClose} title="Tutup (Esc)">
            ✕
          </button>
        </div>
      </header>

      <ChannelTabs tabs={tabs} tabId={tabId} onTab={onTab} />

      <div className="tv-guide-scroll">
        {visible.length === 0 ? (
          <p className="tv-empty">
            {tabId === "fav" && !query
              ? "Belum ada favorit. Ketuk bintang pada channel untuk menandai."
              : "Tidak ada channel yang cocok."}
          </p>
        ) : (
          <div className="tv-grid" ref={gridRef} role="listbox" aria-label="Channel">
            {visible.map((channel, index) => {
              const playing = channel.id === activeId;
              const hasDrm = channel.sources.some((source) => source.drm);
              const favorite = favoriteSet.has(channel.id);
              return (
                <div key={channel.id} className="tv-tile-wrap">
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === highlight}
                    data-i={index}
                    className={`tv-tile ${index === highlight ? "hl" : ""} ${playing ? "playing" : ""}`}
                    onClick={() => onTune(channel)}
                    onMouseMove={() => index !== highlight && setHighlight(index)}
                  >
                    <span className="tv-tile-top">
                      <span className="tv-tile-num">{pad(numberOf(channel.id))}</span>
                      {hasDrm && <IconDrm className="tv-tile-drm" />}
                    </span>
                    <span className="tv-tile-logo">
                      <ChannelLogo channel={channel} />
                    </span>
                    <span className="tv-tile-name" title={channel.name}>
                      {channel.name}
                    </span>
                    <span className="tv-tile-group">
                      {playing ? "● Sedang diputar" : channel.group}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`tv-tile-star ${favorite ? "on" : ""}`}
                    onClick={() => onToggleFavorite(channel.id)}
                    aria-pressed={favorite}
                    aria-label={
                      favorite
                        ? `Hapus ${channel.name} dari favorit`
                        : `Tambahkan ${channel.name} ke favorit`
                    }
                  >
                    <IconStar filled={favorite} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <footer className="tv-keys">
        <span><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> pilih</span>
        <span><kbd>PgUp</kbd><kbd>PgDn</kbd> ganti daftar</span>
        <span><kbd>Enter</kbd> putar</span>
        <span><kbd>/</kbd> cari</span>
        <span><kbd>V</kbd> favorit</span>
        <span><kbd>Esc</kbd> tutup</span>
      </footer>
    </section>
  );
}
