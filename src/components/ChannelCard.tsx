"use client";

import { useState } from "react";
import type { Channel } from "@/lib/types";
import { initialsOf, typeLabel } from "@/lib/format";
import { IconDrm, IconPlay, IconStar } from "./Icons";

interface ChannelCardProps {
  channel: Channel;
  isFavorite: boolean;
  onPlay: (channel: Channel) => void;
  onToggleFavorite: (id: string) => void;
}

export default function ChannelCard({
  channel,
  isFavorite,
  onPlay,
  onToggleFavorite,
}: ChannelCardProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  const primary = channel.sources[0];
  const hasDrm = channel.sources.some((source) => source.drm);
  const showLogo = channel.logo && !logoFailed;

  return (
    <article className="channel-card glass">
      <button
        type="button"
        className="card-main"
        onClick={() => onPlay(channel)}
        aria-label={`Putar ${channel.name}`}
      >
        <div className="card-topline">
          <span className={`type-badge ${primary?.type ?? "auto"}`}>
            {typeLabel(primary?.type ?? "auto")}
          </span>
          {hasDrm && (
            <span className="drm-badge" title="Dilindungi DRM ClearKey">
              <IconDrm />
            </span>
          )}
        </div>

        <div className="logo-box">
          {showLogo ? (
            <img
              src={channel.logo}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <span className="logo-fallback">{initialsOf(channel.name)}</span>
          )}
        </div>

        <div className="card-info">
          <h3 title={channel.name}>{channel.name}</h3>
          <p title={channel.group}>{channel.group}</p>
        </div>

        <div className="card-foot">
          <span>{channel.sources.length} sumber</span>
          <span>{channel.category}</span>
        </div>
      </button>

      <button
        type="button"
        className={`fav-toggle ${isFavorite ? "active" : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          onToggleFavorite(channel.id);
        }}
        aria-label={
          isFavorite
            ? `Hapus ${channel.name} dari favorit`
            : `Tambahkan ${channel.name} ke favorit`
        }
        aria-pressed={isFavorite}
      >
        <IconStar filled={isFavorite} />
      </button>

      <span className="play-fab" aria-hidden="true">
        <span className="play-fab-inner">
          <IconPlay />
        </span>
      </span>
    </article>
  );
}
