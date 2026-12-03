"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Channel } from "@/lib/types";
import { matchesQuery, pad, type ListTab } from "@/lib/tv";
import ChannelLogo from "./ChannelLogo";
import ChannelTabs from "./ChannelTabs";
import { IconDrm, IconGrid, IconSearch, IconStar } from "./Icons";

export interface ListViewProps {
  tabs: ListTab[];
  tabId: string;
  onTab: (id: string) => void;
  /** Channel pada tab aktif (belum difilter pencarian). */
  channels: Channel[];
  numberOf: (id: string) => number;
  favoriteSet: Set<string>;
  activeId: string | null;
  onTune: (channel: Channel) => void;
  onToggleFavorite: (id: string) => void;
  onClose: () => void;
  onSwitch: () => void;
  autoFocusSearch?: boolean;
}

/**
 * Panel daftar channel di sisi kiri (tombol OK/Enter).
 * ↑↓ pilih, ←→ ganti daftar, Enter putar, / cari, V favorit.
 */
export default function ChannelPanel({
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
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const firstScroll = useRef(true);

  const visible = useMemo(
    () => channels.filter((channel) => matchesQuery(channel, query)),
    [channels, query],
  );

  // Mulai dari channel yang sedang diputar.
  useEffect(() => {
    const at = visible.findIndex((channel) => channel.id === activeId);
    setHighlight(at >= 0 ? at : 0);
    firstScroll.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, query]);

  useEffect(() => {
    if (autoFocusSearch) searchRef.current?.focus();
  }, [autoFocusSearch]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-i="${highlight}"]`);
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
      const shiftTab = (delta: number) => {
        const at = allTabs.findIndex((tab) => tab.id === currentTab);
        const next = allTabs[(at + delta + allTabs.length) % allTabs.length];
        if (next) onTab(next.id);
      };

      switch (event.key) {
        case "ArrowDown":
          setHighlight(Math.min(last, current + 1));
          break;
        case "ArrowUp":
          setHighlight(Math.max(0, current - 1));
          break;
        case "PageDown":
          setHighlight(Math.min(last, current + 8));
          break;
        case "PageUp":
          setHighlight(Math.max(0, current - 8));
          break;
        case "Home":
          setHighlight(0);
          break;
        case "End":
          setHighlight(last);
          break;
        case "ArrowRight":
          shiftTab(1);
          break;
        case "ArrowLeft":
          shiftTab(-1);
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
    <>
      <div className="tv-scrim" onMouseDown={onClose} aria-hidden="true" />
      <aside className="tv-panel" role="dialog" aria-modal="true" aria-label="Daftar channel">
        <header className="tv-panel-head">
          <div>
            <p className="tv-kicker">RereTv</p>
            <h2>Daftar Channel</h2>
          </div>
          <button type="button" className="tv-iconbtn" onClick={onSwitch} title="Panduan (G)">
            <IconGrid />
          </button>
        </header>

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
            placeholder="Cari channel…  ( / )"
            aria-label="Cari channel"
            spellCheck={false}
          />
        </div>

        <ChannelTabs tabs={tabs} tabId={tabId} onTab={onTab} />

        <div className="tv-list" ref={listRef} role="listbox" aria-label="Channel">
          {visible.length === 0 && (
            <p className="tv-empty">
              {tabId === "fav" && !query
                ? "Belum ada favorit. Tekan V pada channel untuk menandai."
                : "Tidak ada channel yang cocok."}
            </p>
          )}
          {visible.map((channel, index) => {
            const playing = channel.id === activeId;
            const hasDrm = channel.sources.some((source) => source.drm);
            return (
              <button
                key={channel.id}
                type="button"
                role="option"
                aria-selected={index === highlight}
                data-i={index}
                className={`tv-row ${index === highlight ? "hl" : ""} ${playing ? "playing" : ""}`}
                onClick={() => onTune(channel)}
                onMouseMove={() => index !== highlight && setHighlight(index)}
              >
                <span className="tv-row-num">{pad(numberOf(channel.id))}</span>
                <span className="tv-row-logo">
                  <ChannelLogo channel={channel} />
                </span>
                <span className="tv-row-text">
                  <b>{channel.name}</b>
                  <small>{channel.group}</small>
                </span>
                {hasDrm && <IconDrm className="tv-row-drm" />}
                {favoriteSet.has(channel.id) && <IconStar filled className="tv-row-fav" />}
                {playing && <span className="tv-row-live">LIVE</span>}
              </button>
            );
          })}
        </div>

        <footer className="tv-keys">
          <span><kbd>↑</kbd><kbd>↓</kbd> pilih</span>
          <span><kbd>←</kbd><kbd>→</kbd> daftar</span>
          <span><kbd>Enter</kbd> putar</span>
          <span><kbd>V</kbd> favorit</span>
          <span><kbd>Esc</kbd> tutup</span>
        </footer>
      </aside>
    </>
  );
}
