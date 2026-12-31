/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, eventCaptures } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { requireOwnerFullAccess } from "@/lib/owner-access";
import { publishRealtimeEvent } from "@/lib/realtime-bus";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const createSchema = z.object({
  eventUid: z.string().trim().min(2).max(80),
  eventType: z.enum(["normal", "possible_violation", "unknown_person"]).default("normal"),
  actionTag: z.string().trim().max(120).optional().default(""),
  cameraName: z.string().trim().max(140).default("Live Camera"),
  location: z.string().trim().max(160).optional().default(""),
  personName: z.string().trim().max(160).optional().default("Unknown"),
  personId: z.string().trim().max(64).optional().default("UNKNOWN"),
  confidence: z.number().min(0).max(1).optional().default(0),
  originalSha256: z.string().max(64).optional().default(""),
  shotsJson: z.record(z.string(), z.string()).optional().default({}),
});

const reviewSchema = z.object({
  id: z.number().int().positive(),
  reviewStatus: z.enum(["pending", "confirmed", "dismissed"]),
  reviewNotes: z.string().max(500).optional().default(""),
});

/** GET — lists 7-shot event captures from PostgreSQL, merging any fresh bridge captures. */
export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const sp = new URL(request.url).searchParams;
    const eventType = sp.get("eventType") || sp.get("type") || "";
    const cameraName = sp.get("cameraName") || "";
    const shouldSync = sp.get("sync") !== "0";

    if (shouldSync) {
      try {
        const res = await fetch(`${bridgeUrl()}/events/captures?limit=100`, {
          headers: buildSignedBridgeHeaders("GET", "/events/captures"),
          cache: "no-store",
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            events?: Array<{
              event_uid?: string;
              event_id?: string;
              event_type?: string;
              action_tag?: string;
              camera_name?: string;
              location?: string;
              person_name?: string;
              person_id?: string;
              confidence?: number;
              original_sha256?: string;
              shots?: Record<string, string>;
            }>;
            captures?: Array<{
              event_uid?: string;
              event_id?: string;
              event_type?: string;
              action_tag?: string;
              camera_name?: string;
              location?: string;
              person_name?: string;
              person_id?: string;
              confidence?: number;
              original_sha256?: string;
              shots?: Record<string, string>;
            }>;
          };
          for (const item of data.events ?? data.captures ?? []) {
            const uid = item.event_uid || item.event_id;
            if (!uid) continue;
            const rawType = item.event_type || "normal";
            const safeType =
              rawType === "possible_violation" || rawType === "unknown_person" || rawType === "normal"
                ? rawType
                : "possible_violation";
            await db
              .insert(eventCaptures)
              .values({
                eventUid: uid,
                eventType: safeType,
                actionTag: item.action_tag || "",
                cameraName: item.camera_name || "Live Camera",
                location: item.location || "",
                personName: item.person_name || "Unknown",
                personId: item.person_id || "UNKNOWN",
                confidence: Number(item.confidence ?? 0),
                originalSha256: item.original_sha256 || "",
                shotsJson: item.shots ?? {},
              })
              .onConflictDoNothing();
          }
        }
      } catch {
        // Bridge offline; return stored PostgreSQL captures cleanly.
      }
    }

    let rows = await db
      .select()
      .from(eventCaptures)
      .orderBy(desc(eventCaptures.createdAt))
      .limit(250);

    if (eventType && eventType !== "all") {
      rows = rows.filter((r) => r.eventType === eventType);
    }
    if (cameraName && cameraName !== "all") {
      rows = rows.filter((r) => r.cameraName.toLowerCase().includes(cameraName.toLowerCase()));
    }

    return NextResponse.json({
      captures: rows,
      total: rows.length,
      counts: {
        normal: rows.filter((r) => r.eventType === "normal").length,
        possible_violation: rows.filter((r) => r.eventType === "possible_violation").length,
        unknown_person: rows.filter((r) => r.eventType === "unknown_person").length,
        pending_review: rows.filter((r) => r.eventType === "possible_violation" && r.reviewStatus === "pending").length,
      },
    });
  } catch (err) {
    console.error("GET /api/event-captures failed:", err);
    return NextResponse.json({ error: "Failed to load 7-shot event captures." }, { status: 500 });
  }
}

/** POST — persists a 7-shot event capture record. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid event capture payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const [created] = await db
      .insert(eventCaptures)
      .values(parsed.data)
      .onConflictDoNothing()
      .returning();

    if (created) {
      publishRealtimeEvent({
        type: "alert_dispatched",
        severity: parsed.data.eventType === "possible_violation" ? "HIGH" : parsed.data.eventType === "unknown_person" ? "WARNING" : "INFO",
        title: parsed.data.eventType === "possible_violation" ? "Possible Violation — Captured" : "7-Shot Event Captured",
        message: `${parsed.data.personName} on ${parsed.data.cameraName}`,
        payload: {
          eventUid: created.eventUid,
          photoUrl: parsed.data.shotsJson?.["02_annotated.jpg"] || parsed.data.shotsJson?.["01_full_frame.jpg"] || "",
          eventType: created.eventType,
        },
      });
    }

    return NextResponse.json({ ok: true, capture: created ?? null }, { status: 201 });
  } catch (err) {
    console.error("POST /api/event-captures failed:", err);
    return NextResponse.json({ error: "Failed to save event capture." }, { status: 500 });
  }
}

/** PATCH — Reviewer queue action (non-accusatory: Possible violation — needs review). */
export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = reviewSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid review update.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const [updated] = await db
      .update(eventCaptures)
      .set({
        reviewStatus: parsed.data.reviewStatus,
        reviewNotes: parsed.data.reviewNotes,
        reviewedBy: auth.user.name,
      })
      .where(eq(eventCaptures.id, parsed.data.id))
      .returning();

    if (!updated) return NextResponse.json({ error: "Event capture not found." }, { status: 404 });

    await writeAudit(
      auth.user.name,
      "event_capture.review",
      updated.eventUid,
      `Possible violation review -> ${parsed.data.reviewStatus}${parsed.data.reviewNotes ? ` (${parsed.data.reviewNotes})` : ""}`,
      "info",
    );

    return NextResponse.json({ ok: true, capture: updated });
  } catch (err) {
    console.error("PATCH /api/event-captures failed:", err);
    return NextResponse.json({ error: "Failed to update review status." }, { status: 500 });
  }
}

/** DELETE — deletes a single event capture (`?id=<n>`) or clears all (`?all=1`) from PostgreSQL + disk. */
export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const sp = new URL(request.url).searchParams;
    const clearAll = sp.get("all") === "1";

    if (clearAll) {
      const ownerCheck = await requireOwnerFullAccess(auth.user);
      if (!ownerCheck.ok) return ownerCheck.response;
      await db.delete(eventCaptures);
      await fetch(`${bridgeUrl()}/events/captures`, {
        method: "DELETE",
        headers: buildSignedBridgeHeaders("DELETE", "/events/captures"),
        signal: AbortSignal.timeout(8000),
      }).catch(() => undefined);
      await writeAudit(auth.user.name, "event_capture.clear_all", "all", "Cleared all 7-shot event captures", "warning");
      return NextResponse.json({ ok: true, cleared: true });
    }

    const id = Number(sp.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Provide ?id=<event_id> or ?all=1." }, { status: 400 });
    }

    const [deleted] = await db.delete(eventCaptures).where(eq(eventCaptures.id, id)).returning();
    if (!deleted) {
      return NextResponse.json({ error: "Event capture not found." }, { status: 404 });
    }

    await fetch(`${bridgeUrl()}/events/captures/${encodeURIComponent(deleted.eventUid)}`, {
      method: "DELETE",
      headers: buildSignedBridgeHeaders("DELETE", `/events/captures/${deleted.eventUid}`),
      signal: AbortSignal.timeout(6000),
    }).catch(() => undefined);

    await writeAudit(auth.user.name, "event_capture.delete", deleted.eventUid, `Deleted event capture ${deleted.eventUid}`, "info");
    return NextResponse.json({ ok: true, deletedId: id, eventUid: deleted.eventUid });
  } catch (err) {
    console.error("DELETE /api/event-captures failed:", err);
    return NextResponse.json({ error: "Failed to delete event capture." }, { status: 500 });
  }
}
