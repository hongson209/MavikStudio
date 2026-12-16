import { useSyncExternalStore } from "react";

let revision = 0;
const listeners = new Set<() => void>();

function fontsLoaded() {
  revision++;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (!listeners.size) document.fonts.addEventListener("loadingdone", fontsLoaded);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) document.fonts.removeEventListener("loadingdone", fontsLoaded);
  };
}

// Measurements taken while a web font is loading use fallback metrics.
export function useFontLayout() {
  return useSyncExternalStore(subscribe, () => revision);
}
