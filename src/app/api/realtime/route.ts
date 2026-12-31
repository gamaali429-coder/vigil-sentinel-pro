/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getRecentRealtimeEvents, subscribeRealtime } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

/** GET — Authenticated Server-Sent Events (SSE) real-time event stream. */
export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          /* client closed */
        }
      };
      send(": connected\n\n");
      for (const recent of getRecentRealtimeEvents(5).reverse()) {
        send(`data: ${JSON.stringify(recent)}\n\n`);
      }
      unsubscribe = subscribeRealtime((ev) => {
        send(`data: ${JSON.stringify(ev)}\n\n`);
      });
      keepAlive = setInterval(() => send(": ping\n\n"), 15_000);
    },
    cancel() {
      if (keepAlive) clearInterval(keepAlive);
      unsubscribe?.();
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
