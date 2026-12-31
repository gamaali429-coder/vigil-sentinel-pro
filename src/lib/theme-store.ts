/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Theme and reduced-motion preferences stored externally in DOM attributes +
 * localStorage and exposed via useSyncExternalStore for tear-free React 19 updates.
 */
export type Theme = "dark" | "light";

const STORAGE_KEY = "vigilai_theme";
const MOTION_KEY = "vigil_reduced_motion";
const listeners = new Set<() => void>();
const motionListeners = new Set<() => void>();

function readTheme(): Theme {
  if (typeof window === "undefined") return "light";
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light" || attr === "dark") return attr;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function subscribeTheme(callback: () => void): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

export function getThemeSnapshot(): Theme {
  return readTheme();
}

export function getThemeServerSnapshot(): Theme {
  return "light";
}

export function applyTheme(next: Theme): void {
  if (typeof window === "undefined") return;
  document.documentElement.setAttribute("data-theme", next);
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* private mode */
  }
  for (const listener of listeners) listener();
}

export function toggleTheme(): void {
  applyTheme(readTheme() === "dark" ? "light" : "dark");
}

function readReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  const attr = document.documentElement.getAttribute("data-reduced-motion");
  if (attr === "true") return true;
  if (attr === "false") return false;
  try {
    const saved = window.localStorage.getItem(MOTION_KEY);
    if (saved === "1") return true;
    if (saved === "0") return false;
  } catch {
    /* ignore */
  }
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function subscribeReducedMotion(callback: () => void): () => void {
  motionListeners.add(callback);
  return () => {
    motionListeners.delete(callback);
  };
}

export function getReducedMotionSnapshot(): boolean {
  return readReducedMotion();
}

export function getReducedMotionServerSnapshot(): boolean {
  return false;
}

export function applyReducedMotion(next: boolean): void {
  if (typeof window === "undefined") return;
  document.documentElement.setAttribute("data-reduced-motion", next ? "true" : "false");
  try {
    window.localStorage.setItem(MOTION_KEY, next ? "1" : "0");
  } catch {
    /* ignore */
  }
  for (const listener of motionListeners) listener();
}

export function toggleReducedMotion(): void {
  applyReducedMotion(!readReducedMotion());
}
