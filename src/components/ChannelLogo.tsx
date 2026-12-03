"use client";

import { useState } from "react";
import type { Channel } from "@/lib/types";
import { initialsOf } from "@/lib/format";

export default function ChannelLogo({ channel }: { channel: Channel }) {
  const [failed, setFailed] = useState(false);

  return channel.logo && !failed ? (
    <img
      src={channel.logo}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="tv-logo-fallback">{initialsOf(channel.name)}</span>
  );
}
