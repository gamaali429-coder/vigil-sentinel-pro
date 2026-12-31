"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useEffect, useRef } from "react";
import type { RealtimeEvent } from "@/lib/realtime-bus";

/**
 * React hook subscribing to `/api/realtime` SSE bus with exponential-backoff reconnect.
 */
export function useRealtimeEvents(onEvent: (ev: RealtimeEvent) => void, enabled = true): void {
  const cbRef = useRef(onEvent);
  useEffect(() => {
    cbRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof EventSource === "undefined") return;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let backoff = 1000;
    let closed = false;

    const connect = () => {
      if (closed) return;
      es = new EventSource("/api/realtime");
      es.onopen = () => {
        backoff = 1000;
      };
      es.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as RealtimeEvent;
          if (parsed && parsed.id && parsed.type) {
            cbRef.current(parsed);
          }
        } catch {
          /* ignore heartbeat comments or malformed frame */
        }
      };
      es.onerror = () => {
        es?.close();
        if (!closed) {
          retryTimer = setTimeout(connect, backoff);
          backoff = Math.min(15000, backoff * 2);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [enabled]);
}
