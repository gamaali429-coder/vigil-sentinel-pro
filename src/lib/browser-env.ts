/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { useSyncExternalStore } from "react";

/**
 * Immutable browser-environment facts (secure context, iframe embedding).
 * Read through useSyncExternalStore so no component needs a mount effect that
 * calls setState — that pattern is what triggers cascading first-paint renders.
 */

const neverChanges = (): (() => void) => () => undefined;

export function getSecureContext(): boolean {
  return typeof window === "undefined" ? true : window.isSecureContext;
}

export function getIsEmbedded(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin frame access throws — that itself proves we are embedded.
    return true;
  }
}

const serverFalse = (): boolean => false;
const serverTrue = (): boolean => true;

export function useSecureContext(): boolean {
  return useSyncExternalStore(neverChanges, getSecureContext, serverTrue);
}

export function useIsEmbeddedFrame(): boolean {
  return useSyncExternalStore(neverChanges, getIsEmbedded, serverFalse);
}
