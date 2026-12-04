"use client";

import type { Channel } from "@/lib/types";
import { pad } from "@/lib/tv";
import ChannelLogo from "./ChannelLogo";
import {
  IconChevronDown,
  IconChevronUp,
  IconGrid,
  IconList,
  IconSearch,
  IconStar,
} from "./Icons";

export type MobileTab = "list" | "fav" | "guide" | "search";

interface MobileNavProps {
  current: MobileTab;
  favoriteCount: number;
  onSelect: (tab: MobileTab) => void;
}

const ITEMS: Array<{ id: MobileTab; label: string }> = [
  { id: "list", label: "Channel" },
  { id: "fav", label: "Favorit" },
  { id: "guide", label: "Panduan" },
  { id: "search", label: "Cari" },
];

/** Bar navigasi bawah untuk layar HP (mode potret). */
export function MobileNav({ current, favoriteCount, onSelect }: MobileNavProps) {
  return (
    <nav className="mnav" aria-label="Navigasi utama">
      {ITEMS.map((item) => {
        const active = item.id === current;
        return (
          <button
            key={item.id}
            type="button"
            className={`mnav-item ${active ? "active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(item.id)}
          >
            <span className="mnav-icon">
              {item.id === "list" && <IconList />}
              {item.id === "fav" && <IconStar filled={active} />}
              {item.id === "guide" && <IconGrid />}
              {item.id === "search" && <IconSearch />}
              {item.id === "fav" && favoriteCount > 0 && (
                <i className="mnav-badge">{favoriteCount > 99 ? "99+" : favoriteCount}</i>
              )}
            </span>
            <span className="mnav-label">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

interface MobileNowBarProps {
  channel: Channel;
  number: number;
  isFavorite: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleFavorite: () => void;
}

/** Strip "sedang diputar" di bawah video: ganti channel & favorit sekali ketuk. */
export function MobileNowBar({
  channel,
  number,
  isFavorite,
  onPrev,
  onNext,
  onToggleFavorite,
}: MobileNowBarProps) {
  return (
    <div className="mnow">
      <span className="mnow-logo">
        <ChannelLogo channel={channel} />
      </span>
      <span className="mnow-text">
        <b>
          <em>{pad(number)}</em> {channel.name}
        </b>
        <small>{channel.group}</small>
      </span>
      <button
        type="button"
        className={`mnow-btn ${isFavorite ? "fav" : ""}`}
        onClick={onToggleFavorite}
        aria-pressed={isFavorite}
        aria-label={isFavorite ? "Hapus dari favorit" : "Tambahkan ke favorit"}
      >
        <IconStar filled={isFavorite} />
      </button>
      <button type="button" className="mnow-btn" onClick={onPrev} aria-label="Channel sebelumnya">
        <IconChevronDown />
      </button>
      <button type="button" className="mnow-btn" onClick={onNext} aria-label="Channel selanjutnya">
        <IconChevronUp />
      </button>
    </div>
  );
}
