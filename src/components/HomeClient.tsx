"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Channel, ChannelsPayload } from "@/lib/types";
import { initialsOf } from "@/lib/format";
import ChannelCard from "./ChannelCard";
import PlayerModal from "./PlayerModal";
import {
  IconPlay,
  IconRefresh,
  IconSearch,
  IconShield,
  IconShuffle,
  IconSignal,
  IconStar,
  IconTv,
} from "./Icons";

interface HomeClientProps {
  initialData: ChannelsPayload | null;
  initialError: string;
}

export default function HomeClient({ initialData, initialError }: HomeClientProps) {
  const [data, setData] = useState<ChannelsPayload | null>(initialData);
  const [error, setError] = useState(initialError);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [category, setCategory] = useState("Semua");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [favoritesReady, setFavoritesReady] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [recentReady, setRecentReady] = useState(false);
  const [active, setActive] = useState<Channel | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("faaetv:favorites") ?? "[]");
      if (Array.isArray(stored)) {
        setFavorites(stored.filter((item): item is string => typeof item === "string"));
      }
    } catch {
      // localStorage tidak tersedia / data rusak
    }
    setFavoritesReady(true);

    try {
      const stored = JSON.parse(localStorage.getItem("faaetv:recent") ?? "[]");
      if (Array.isArray(stored)) {
        setRecent(stored.filter((item): item is string => typeof item === "string"));
      }
    } catch {
      // abaikan
    }
    setRecentReady(true);
  }, []);

  useEffect(() => {
    if (!favoritesReady) return;
    try {
      localStorage.setItem("faaetv:favorites", JSON.stringify(favorites));
    } catch {
      // abaikan
    }
  }, [favorites, favoritesReady]);

  useEffect(() => {
    if (!recentReady) return;
    try {
      localStorage.setItem("faaetv:recent", JSON.stringify(recent));
    } catch {
      // abaikan
    }
  }, [recent, recentReady]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const channels = data?.channels ?? [];
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const stats = useMemo(() => {
    let sources = 0;
    let hls = 0;
    let dash = 0;
    let drm = 0;

    for (const channel of channels) {
      sources += channel.sources.length;
      for (const source of channel.sources) {
        if (source.type === "dash") dash += 1;
        else hls += 1;
        if (source.drm) drm += 1;
      }
    }

    return { sources, hls, dash, drm };
  }, [channels]);

  const recentChannels = useMemo(() => {
    const lookup = new Map(channels.map((channel) => [channel.id, channel]));
    return recent
      .map((id) => lookup.get(id))
      .filter((channel): channel is Channel => Boolean(channel))
      .slice(0, 10);
  }, [channels, recent]);

  const visible = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();

    return channels.filter((channel) => {
      if (category !== "Semua" && channel.category !== category) return false;
      if (favoritesOnly && favoritesReady && !favoriteSet.has(channel.id)) return false;

      if (needle) {
        const haystack = `${channel.name} ${channel.group} ${channel.category}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }

      return true;
    });
  }, [channels, category, deferredQuery, favoritesOnly, favoritesReady, favoriteSet]);

  const total = data?.total ?? 0;
  const categoryCount = data?.categories.length ?? 0;
  const onlinePlaylists = data?.playlists.filter((item) => item.ok).length ?? 0;
  const totalPlaylists = data?.playlists.length ?? 3;

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [id, ...current],
    );
  }, []);

  const openChannel = useCallback((channel: Channel) => {
    setActive(channel);
    setRecent((current) => [
      channel.id,
      ...current.filter((item) => item !== channel.id),
    ].slice(0, 12));
  }, []);

  const scrollToChannels = useCallback(() => {
    document.getElementById("channels")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const playRandom = useCallback(() => {
    if (channels.length === 0) return;
    openChannel(channels[Math.floor(Math.random() * channels.length)]);
  }, [channels, openChannel]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/channels?refresh=1", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = (await response.json()) as ChannelsPayload;
      setData(payload);
      setError("");
    } catch {
      setError("Gagal memperbarui playlist. Menampilkan data terakhir jika tersedia.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  const activeCategory = category === "Semua" ? null : category;

  return (
    <div className="page">
      <div className="backdrop" aria-hidden="true">
        <span className="orb orb-a" />
        <span className="orb orb-b" />
        <span className="orb orb-c" />
      </div>

      <header className="topbar glass">
        <button
          type="button"
          className="brand"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Rere TV, kembali ke atas"
        >
          <span className="brand-mark">
            <IconPlay />
          </span>
          <span className="brand-text">
            FAAE<span>TV</span>
          </span>
        </button>

        <div className="searchbox">
          <IconSearch className="search-icon" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
            placeholder="Cari channel, kategori, grup…"
            aria-label="Cari channel"
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => setQuery("")}
              aria-label="Hapus pencarian"
            >
              ×
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>

        <div className="topbar-status">
          <span className="live-pill">
            <span className="live-dot" />
            LIVE
          </span>
          <span className="topbar-count">{total > 0 ? `${total} channel` : "Memuat…"}</span>
        </div>
      </header>

      <main id="top">
        <section className="hero glass">
          <div className="hero-copy">
            <span className="eyebrow">
              <span className="live-dot" />
              IPTV Glass · {total} channel
            </span>
            <h1>
              TV favoritmu,
              <br />
              <span className="gradient-text">dalam satu kaca.</span>
            </h1>
            <p>
              Nonton channel nasional, olahraga, film, berita, dan hiburan dari dua
              playlist sekaligus. Tampilan ringan, pencarian cepat, dan player HLS/DASH
              yang diproksikan agar bebas CORS.
            </p>

            <div className="hero-actions">
              <button type="button" className="btn btn-primary" onClick={scrollToChannels}>
                Jelajahi Channel
                <IconPlay />
              </button>
              <button type="button" className="btn btn-ghost" onClick={playRandom}>
                <IconShuffle />
                Acak Channel
              </button>
            </div>

            <div className="hero-meta">
              <span>
                <IconTv />
                {total} channel
              </span>
              <span>
                <IconSignal />
                {stats.sources} sumber
              </span>
              <span>
                <IconShield />
                Proxy + DRM
              </span>
            </div>
          </div>

          <div className="hero-panel">
            <div className="panel-head">
              <span>Ringkasan</span>
              <span className="status-ok">online</span>
            </div>

            <div className="stat-grid">
              <div className="stat">
                <strong>{total}</strong>
                <span>Channel</span>
              </div>
              <div className="stat">
                <strong>{categoryCount}</strong>
                <span>Kategori</span>
              </div>
              <div className="stat">
                <strong>{stats.sources}</strong>
                <span>Sumber stream</span>
              </div>
              <div className="stat">
                <strong>
                  {onlinePlaylists}/{totalPlaylists}
                </strong>
                <span>Playlist aktif</span>
              </div>
            </div>

            <div className="panel-list">
              <div>
                <span>HLS / hls.js</span>
                <b>{stats.hls}</b>
              </div>
              <div>
                <span>DASH / Shaka</span>
                <b>{stats.dash}</b>
              </div>
              <div>
                <span>DRM (ClearKey/Widevine)</span>
                <b>{stats.drm}</b>
              </div>
            </div>

            <p className="panel-note">
              Data playlist disegarkan otomatis tiap 5 menit. Stream diproksikan agar
              aman dari CORS dan mixed content.
            </p>
          </div>
        </section>

        {recentChannels.length > 0 && (
          <section className="recent" aria-label="Terakhir ditonton">
            <div className="section-mini-head">
              <h2>Terakhir ditonton</h2>
              <span>{recentChannels.length} channel</span>
            </div>
            <div className="recent-row">
              {recentChannels.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  className="recent-chip"
                  onClick={() => openChannel(channel)}
                >
                  <span className="recent-logo">
                    {channel.logo ? (
                      <img
                        src={channel.logo}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(event) => {
                          event.currentTarget.style.display = "none";
                        }}
                      />
                    ) : (
                      initialsOf(channel.name)
                    )}
                  </span>
                  {channel.name}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="channels" id="channels">
          <div className="section-head">
            <div>
              <p className="section-kicker">Jelajahi</p>
              <h2>
                {favoritesOnly
                  ? "Favoritmu"
                  : activeCategory
                    ? activeCategory
                    : "Semua Channel"}
              </h2>
            </div>

            <div className="section-tools">
              <button
                type="button"
                className={`tool-btn ${favoritesOnly ? "active" : ""}`}
                onClick={() => setFavoritesOnly((value) => !value)}
                aria-pressed={favoritesOnly}
              >
                <IconStar filled={favoritesOnly || favorites.length > 0} />
                Favorit
                {favorites.length > 0 && <span className="count">{favorites.length}</span>}
              </button>
              <button
                type="button"
                className={`tool-btn icon ${refreshing ? "spinning" : ""}`}
                onClick={refresh}
                aria-label="Muat ulang playlist"
                disabled={refreshing}
              >
                <IconRefresh />
              </button>
            </div>
          </div>

          <div className="chips">
            <button
              type="button"
              className={`chip ${category === "Semua" && !favoritesOnly ? "active" : ""}`}
              onClick={() => {
                setCategory("Semua");
                setFavoritesOnly(false);
              }}
            >
              Semua
              <span>{total}</span>
            </button>
            {(data?.categories ?? []).map((item) => (
              <button
                key={item.name}
                type="button"
                className={`chip ${
                  category === item.name && !favoritesOnly ? "active" : ""
                }`}
                onClick={() => {
                  setCategory(item.name);
                  setFavoritesOnly(false);
                }}
              >
                {item.name}
                <span>{item.count}</span>
              </button>
            ))}
          </div>

          {error && data && (
            <div className="inline-warn">
              {error} Coba muat ulang dengan tombol refresh.
            </div>
          )}

          <div className="result-line">
            <span>
              Menampilkan <b>{visible.length}</b> dari <b>{total}</b> channel
            </span>
            {query && <span>pencarian “{query}”</span>}
          </div>

          {!data ? (
            error ? (
              <div className="empty-state glass">
                <div className="empty-icon">
                  <IconSignal />
                </div>
                <h3>Playlist belum bisa dimuat</h3>
                <p>{error}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={refresh}
                  disabled={refreshing}
                >
                  {refreshing ? "Memuat…" : "Coba lagi"}
                </button>
              </div>
            ) : (
              <div className="channel-grid" aria-hidden="true">
                {Array.from({ length: 12 }).map((_item, index) => (
                  <div key={index} className="skeleton-card" />
                ))}
              </div>
            )
          ) : visible.length > 0 ? (
            <div className="channel-grid">
              {visible.map((channel) => (
                <ChannelCard
                  key={channel.id}
                  channel={channel}
                  isFavorite={favoriteSet.has(channel.id)}
                  onPlay={openChannel}
                  onToggleFavorite={toggleFavorite}
                />
              ))}
            </div>
          ) : (
            <div className="empty-state glass">
              <div className="empty-icon">
                <IconSearch />
              </div>
              <h3>Tidak ada channel yang cocok</h3>
              <p>
                {favoritesOnly
                  ? "Belum ada favorit di filter ini. Tandai channel dengan ikon bintang."
                  : "Coba kata kunci lain atau pilih kategori yang berbeda."}
              </p>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setQuery("");
                  setCategory("Semua");
                  setFavoritesOnly(false);
                }}
              >
                Reset filter
              </button>
            </div>
          )}
        </section>
      </main>

      <footer className="footer">
        <p>
          Rere TV · Player IPTV glassmorphism. Semua stream disediakan pihak ketiga;
          gunakan hanya untuk konten yang legal di wilayahmu.
        </p>
        <p className="footer-tech">Next.js · hls.js · Shaka Player · ClearKey</p>
      </footer>

      {active && (
        <PlayerModal
          key={active.id}
          channel={active}
          isFavorite={favoriteSet.has(active.id)}
          onToggleFavorite={toggleFavorite}
          onClose={() => setActive(null)}
        />
      )}
    </div>
  );
}
