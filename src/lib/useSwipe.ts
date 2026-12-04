"use client";

import { useRef, type TouchEvent } from "react";

interface SwipeOptions {
  onLeft?: () => void;
  onRight?: () => void;
  /** Jarak horizontal minimum (px) supaya dianggap geseran. */
  minDistance?: number;
  /** Sentuhan yang dimulai di elemen ini diabaikan (mis. strip tab yang bisa digulir). */
  ignoreSelector?: string;
}

/**
 * Deteksi geser kiri/kanan di layar sentuh tanpa mengganggu gulir vertikal:
 * geseran harus jelas horizontal dan cepat.
 */
export function useSwipe({ onLeft, onRight, minDistance = 64, ignoreSelector }: SwipeOptions) {
  const start = useRef<{ x: number; y: number; t: number } | null>(null);

  return {
    onTouchStart(event: TouchEvent) {
      const touch = event.touches[0];
      const target = event.target as HTMLElement;
      if (event.touches.length !== 1 || (ignoreSelector && target.closest(ignoreSelector))) {
        start.current = null;
        return;
      }
      start.current = { x: touch.clientX, y: touch.clientY, t: Date.now() };
    },
    onTouchEnd(event: TouchEvent) {
      const origin = start.current;
      start.current = null;
      if (!origin) return;

      const touch = event.changedTouches[0];
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Date.now() - origin.t > 700) return;
      if (Math.abs(dx) < minDistance || Math.abs(dx) < Math.abs(dy) * 1.8) return;

      if (dx < 0) onLeft?.();
      else onRight?.();
    },
    onTouchCancel() {
      start.current = null;
    },
  };
}
