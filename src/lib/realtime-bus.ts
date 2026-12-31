/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Unified Sub-100ms In-Process Real-Time Event Bus for Server-Sent Events (SSE).
 * Eliminates high-overhead `setInterval` polling across Command Center panels.
 */

export type RealtimeEventType =
  | "incident"
  | "sound_event"
  | "cyber_block"
  | "training_job"
  | "attendance"
  | "alert_dispatched"
  | "telemetry"
  | "system";

export interface RealtimeEvent {
  id: string;
  type: RealtimeEventType;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  title: string;
  message: string;
  ts: string;
  payload?: Record<string, unknown>;
}

type Subscriber = (event: RealtimeEvent) => void;

const g = globalThis as typeof globalThis & {
  __vigilRealtimeSubs?: Set<Subscriber>;
  __vigilRealtimeRecent?: RealtimeEvent[];
};

const subscribers = (g.__vigilRealtimeSubs ??= new Set<Subscriber>());
const recentBuffer = (g.__vigilRealtimeRecent ??= []);

export function publishRealtimeEvent(input: Omit<RealtimeEvent, "id" | "ts">): RealtimeEvent {
  const ev: RealtimeEvent = {
    ...input,
    id: `rt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ts: new Date().toISOString(),
  };
  recentBuffer.unshift(ev);
  if (recentBuffer.length > 60) recentBuffer.length = 60;
  for (const sub of subscribers) {
    try {
      sub(ev);
    } catch {
      /* isolate broken listener */
    }
  }
  return ev;
}

export function subscribeRealtime(sub: Subscriber): () => void {
  subscribers.add(sub);
  return () => {
    subscribers.delete(sub);
  };
}

export function getRecentRealtimeEvents(limit = 20): RealtimeEvent[] {
  return recentBuffer.slice(0, Math.max(1, Math.min(limit, 60)));
}
