"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconClose, IconSliders } from "./Icons";

export interface TrackChoice {
  key: string;
  label: string;
  detail?: string;
  active: boolean;
}

export interface TrackSection {
  id: string;
  title: string;
  choices: TrackChoice[];
}

interface PlayerTrackMenuProps {
  sections: TrackSection[];
  onSelect: (sectionId: string, key: string) => void;
  /** Dipanggil tiap menu dibuka/ditutup (supaya overlay tidak menyembunyikan diri). */
  onOpenChange?: (open: boolean) => void;
}

interface PanelLayout {
  bottom: number;
  right: number;
  maxHeight: number;
  /** HP / layar pendek: tampil sebagai bottom sheet selebar layar. */
  sheet: boolean;
}

const SHEET_QUERY = "(max-width: 640px), (max-height: 520px)";

/**
 * Tombol + panel pilihan kualitas, audio, dan subtitle.
 * Panel dirender lewat portal supaya tidak terpotong oleh
 * `overflow: hidden` pada area video.
 */
export default function PlayerTrackMenu({
  sections,
  onSelect,
  onOpenChange,
}: PlayerTrackMenuProps) {
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<PanelLayout | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const visible = sections.filter((section) => section.choices.length > 0);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  // Pastikan menu tertutup saat komponen dilepas (ganti channel/sumber).
  useEffect(() => () => onOpenChange?.(false), [onOpenChange]);

  const place = useCallback(() => {
    const rect = toggleRef.current?.getBoundingClientRect();
    if (!rect) return;
    setLayout({
      // Tombol ada di bar bawah, jadi panel membuka ke atas.
      bottom: window.innerHeight - rect.top + 8,
      right: Math.max(12, window.innerWidth - rect.right),
      maxHeight: Math.max(180, rect.top - 16),
      sheet: window.matchMedia(SHEET_QUERY).matches,
    });
  }, []);

  useEffect(() => {
    if (!open) {
      setHost(null);
      return;
    }
    // Saat fullscreen hanya subtree elemen fullscreen yang tampil, jadi panel
    // harus dirender di dalamnya, bukan di document.body.
    setHost((document.fullscreenElement as HTMLElement | null) ?? document.body);
    place();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (toggleRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const openedWidth = window.innerWidth;
    const dismiss = (event?: Event) => {
      const target = event?.target;
      if (target instanceof Node && panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    // Bar alamat HP yang naik/turun hanya mengubah tinggi: jangan tutup menu.
    const onResize = () => {
      if (window.innerWidth !== openedWidth) setOpen(false);
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", dismiss, true);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [open, place]);

  if (visible.length === 0) return null;

  const quality = visible.find((section) => section.id === "quality");
  const currentQuality = quality?.choices.find((choice) => choice.active)?.label;
  const hasSubtitles = visible.some(
    (section) =>
      section.id === "text" &&
      section.choices.some((choice) => choice.active && choice.key !== "off"),
  );

  return (
    <div className="track-menu">
      <button
        ref={toggleRef}
        type="button"
        className={`track-toggle ${open ? "open" : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        title="Kualitas, audio, dan subtitle"
        onClick={() => setOpen((value) => !value)}
      >
        <IconSliders />
        <span className="track-toggle-label">Track</span>
        {currentQuality && <span className="track-current">{currentQuality}</span>}
        {hasSubtitles && <span className="track-cc">CC</span>}
      </button>

      {open &&
        layout &&
        host &&
        createPortal(
          <>
            {layout.sheet && <div className="track-backdrop" aria-hidden="true" />}
          <div
            ref={panelRef}
            id={panelId}
            className={`track-panel ${layout.sheet ? "is-sheet" : ""}`}
            style={
              layout.sheet
                ? undefined
                : { bottom: layout.bottom, right: layout.right, maxHeight: layout.maxHeight }
            }
            role="menu"
            aria-label="Kualitas, audio, dan subtitle"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="track-panel-head">
              <span>Kualitas &amp; Track</span>
              <button
                type="button"
                className="track-close"
                onClick={() => setOpen(false)}
                aria-label="Tutup pilihan track"
              >
                <IconClose />
              </button>
            </div>

            {visible.map((section) => (
              <div className="track-section" key={section.id}>
                <p className="track-section-title">{section.title}</p>
                <div className="track-options">
                  {section.choices.map((choice) => (
                    <button
                      key={choice.key}
                      type="button"
                      role="menuitemradio"
                      aria-checked={choice.active}
                      className={`track-option ${choice.active ? "active" : ""}`}
                      onClick={() => {
                        onSelect(section.id, choice.key);
                        setOpen(false);
                      }}
                    >
                      <span className="track-option-dot" />
                      <span className="track-option-text">
                        <span className="track-option-label">{choice.label}</span>
                        {choice.detail && (
                          <span className="track-option-detail">{choice.detail}</span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          </>,
          host,
        )}
    </div>
  );
}
