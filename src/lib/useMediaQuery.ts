"use client";

import { useSyncExternalStore } from "react";

/**
 * Pantau media query di client. Di server selalu `false` supaya HTML awal
 * (layout desktop) tidak berbeda dari hasil hidrasi.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
