"use client";

import { useEffect, useRef } from "react";
import type { ListTab } from "@/lib/tv";

interface ChannelTabsProps {
  tabs: ListTab[];
  tabId: string;
  onTab: (id: string) => void;
}

export default function ChannelTabs({ tabs, tabId, onTab }: ChannelTabsProps) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tabId]);

  return (
    <div className="tv-tabs" role="tablist" aria-label="Daftar channel">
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
