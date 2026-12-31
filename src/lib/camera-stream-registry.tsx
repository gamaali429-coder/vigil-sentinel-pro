"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { createContext, useCallback, useContext, useRef, useState } from "react";

interface CameraStreamRegistryValue {
  getStream: (key: string) => MediaStream | null;
  setStream: (key: string, stream: MediaStream) => void;
  stopStream: (key: string) => void;
  activeCount: number;
}

const CameraStreamRegistryContext = createContext<CameraStreamRegistryValue>({
  getStream: () => null,
  setStream: () => undefined,
  stopStream: () => undefined,
  activeCount: 0,
});

/**
 * Global persistent Map<cameraId, MediaStream> mounted above tab switches so
 * active webcams NEVER stop on React re-renders or navigation.
 * A camera stream stops ONLY when the user explicitly clicks its Stop button.
 */
export function CameraStreamProvider({ children }: { children: React.ReactNode }) {
  const streamsRef = useRef<Map<string, MediaStream>>(new Map());
  const [activeCount, setActiveCount] = useState(0);

  const syncCount = useCallback(() => {
    let alive = 0;
    streamsRef.current.forEach((stream, k) => {
      const live = stream.getVideoTracks().some((t) => t.readyState === "live");
      if (live) alive += 1;
      else streamsRef.current.delete(k);
    });
    setActiveCount(alive);
  }, []);

  const getStream = useCallback((key: string): MediaStream | null => {
    const existing = streamsRef.current.get(key) ?? null;
    if (existing && !existing.getVideoTracks().some((t) => t.readyState === "live")) {
      streamsRef.current.delete(key);
      return null;
    }
    return existing;
  }, []);

  const setStream = useCallback(
    (key: string, stream: MediaStream) => {
      const prev = streamsRef.current.get(key);
      if (prev && prev !== stream) {
        prev.getTracks().forEach((t) => t.stop());
      }
      streamsRef.current.set(key, stream);
      syncCount();
    },
    [syncCount],
  );

  const stopStream = useCallback(
    (key: string) => {
      const existing = streamsRef.current.get(key);
      if (existing) {
        existing.getTracks().forEach((t) => t.stop());
        streamsRef.current.delete(key);
      }
      syncCount();
    },
    [syncCount],
  );

  return (
    <CameraStreamRegistryContext.Provider value={{ getStream, setStream, stopStream, activeCount }}>
      {children}
    </CameraStreamRegistryContext.Provider>
  );
}

export function useCameraStreamRegistry(): CameraStreamRegistryValue {
  return useContext(CameraStreamRegistryContext);
}
