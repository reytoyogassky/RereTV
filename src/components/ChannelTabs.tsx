"use client";

import { useEffect, useRef } from "react";
import type { ListTab } from "@/lib/tv";

interface ChannelTabsProps {
  tabs: ListTab[];
  tabId: string;
  onTab: (id: string) => void;
}

export default function ChannelTabs({ tabs, tabId, onTab }: ChannelTabsProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  // Gulir hanya strip tab (scrollIntoView ikut menggeser layout di HP).
  useEffect(() => {
    const strip = stripRef.current;
    const el = activeRef.current;
    if (!strip || !el) return;
    const stripRect = strip.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const target =
      strip.scrollLeft + (elRect.left - stripRect.left) - (stripRect.width - elRect.width) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
  }, [tabId]);

  return (
    <div className="tv-tabs" role="tablist" aria-label="Daftar channel" ref={stripRef}>
      {tabs.map((tab) => {
        const active = tab.id === tabId;
        return (
          <button
            key={tab.id}
            ref={active ? activeRef : undefined}
            type="button"
            role="tab"
            aria-selected={active}
            className={`tv-tab ${active ? "active" : ""}`}
            onClick={() => onTab(tab.id)}
          >
            {tab.label}
            <span>{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}
