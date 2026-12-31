/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { db, featureFlags, hardNegatives, learningVectors, moduleToggles, type FeatureFlagRow } from "@/db";

export interface DefaultFeatureFlagSpec {
  flagKey: string;
  category:
    | "Domain Vision Detectors"
    | "Anti-False-Positive Realism Layers"
    | "Compliance & Scoring Controls"
    | "Attendance & Time-Tracking"
    | "AI Training & Self-Learning"
    | "7 Free AI Providers & Privacy"
    | "Alerts & Automation"
    | "Own AI Factory"
    | "Cyber Defense"
    | "10x AI Predictions"
    | "Omni-Acoustic & Audio-Visual AI";
  label: string;
  description: string;
  defaultEnabled: boolean;
}

/**
 * Complete Master Granular Toggle Switchboard catalog (37 live ON/OFF toggles).
 * Synced live to the Python Vision Bridge without restarting camera streams.
 */
export const DEFAULT_FEATURE_FLAGS: DefaultFeatureFlagSpec[] = [
  // 1. Domain Vision Detectors
  { flagKey: "traffic_rules_engine", category: "Domain Vision Detectors", label: "Traffic Rules Engine", description: "Motorcycle helmet, seatbelt, wrong-way, red-light, speed-limit, lane discipline & triple-riding.", defaultEnabled: true },
  { flagKey: "ppe_safety_engine", category: "Domain Vision Detectors", label: "PPE & Safety Gear Engine", description: "Hard hat, high-vis vest, goggles, gloves, boots, respirator, fall harness & hearing protection.", defaultEnabled: true },
  { flagKey: "chemical_hazmat_engine", category: "Domain Vision Detectors", label: "Chemical & Hazmat Engine", description: "Hazmat suits, liquid/powder spills, gas cylinder upright checks, authorized entry & eyewash clearance.", defaultEnabled: true },
  { flagKey: "animal_detection_engine", category: "Domain Vision Detectors", label: "Realistic Animal & Wildlife Engine", description: "Stray dogs, cats, cattle, birds, rodents & wildlife intrusion with biological motion validation.", defaultEnabled: true },
  { flagKey: "fire_smoke_engine", category: "Domain Vision Detectors", label: "Fire, Flame & Smoke Engine", description: "Optical flame flicker and rising smoke/toxic vapor plume hazard detection.", defaultEnabled: true },
  { flagKey: "perimeter_intrusion_engine", category: "Domain Vision Detectors", label: "Perimeter Intrusion Engine", description: "Restricted zone breach, unauthorized loitering & boundary tripwires.", defaultEnabled: true },
  { flagKey: "student_attendance", category: "Domain Vision Detectors", label: "Student & Workforce Attendance", description: "Face recognition Come/Out check-in/out time-tracking and roster matching.", defaultEnabled: true },
  { flagKey: "electronics_inventory", category: "Domain Vision Detectors", label: "Electronics & Everyday Inventory", description: "Open-vocabulary mobile phones, laptops, chargers, power banks, earbuds & site assets.", defaultEnabled: true },
  { flagKey: "license_plate_ocr", category: "Domain Vision Detectors", label: "License Plate & Label OCR", description: "YOLO26-OCR automatic number plate capture attached to traffic violations.", defaultEnabled: true },

  // 2. Anti-False-Positive Realism Layers
  { flagKey: "realism_geom_filter", category: "Anti-False-Positive Realism Layers", label: "Layer 1 — Geometric & Scale Filter", description: "Rejects tiny specks, impossible aspect ratios, and perspective scale outliers.", defaultEnabled: true },
  { flagKey: "realism_static_masking", category: "Anti-False-Positive Realism Layers", label: "Layer 2 — Static Fixture Masking", description: "Masks unchanging wall sockets, switches, posters, mannequins, and statues.", defaultEnabled: true },
  { flagKey: "realism_pose_binding", category: "Anti-False-Positive Realism Layers", label: "Layer 3 — Pose-Anchored Binding", description: "Anchors hard hats to head, vests to torso, goggles to eyes, gloves to wrists, boots to ankles.", defaultEnabled: true },
  { flagKey: "realism_temporal_voting", category: "Anti-False-Positive Realism Layers", label: "Layer 4 — Multi-Frame Track Consensus", description: "Requires 5-of-7 consistent tracked frames before confirming any violation or compliance status.", defaultEnabled: true },
  { flagKey: "realism_material_check", category: "Anti-False-Positive Realism Layers", label: "Layer 5 — Material & Motion Physics", description: "Verifies neon vest HSV, liquid sheen/spread, flame flicker, and biological animal locomotion.", defaultEnabled: true },
  { flagKey: "realism_vlm_auditor", category: "Anti-False-Positive Realism Layers", label: "Layer 6 — Async 5-AI Vision Crop Auditor", description: "Crops borderline/high-severity detections with 45% context and audits via free Vision LLMs.", defaultEnabled: true },
  { flagKey: "realism_hard_negatives", category: "Anti-False-Positive Realism Layers", label: "Layer 7 — Hard-Negative Suppression", description: "Suppresses Admin-marked false positives using stored visual embeddings & coordinate masks.", defaultEnabled: true },

  // 3. Compliance & Scoring Controls
  { flagKey: "compliance_live_scoring", category: "Compliance & Scoring Controls", label: "Live Track-Deduplicated Scoring %", description: "Computes realistic unique-subject compliance & hazard-free percentages in real time.", defaultEnabled: true },
  { flagKey: "compliance_auto_snapshots", category: "Compliance & Scoring Controls", label: "Auto Violation Evidence Snapshots", description: "Saves SHA-256 hashed JPEG evidence frames asynchronously for confirmed violations.", defaultEnabled: true },
  { flagKey: "compliance_zone_strict_mode", category: "Compliance & Scoring Controls", label: "Zone-Strict Rule Enforcement", description: "Applies elevated PPE/hazmat/speed rules strictly inside calibrated camera polygons.", defaultEnabled: true },
  { flagKey: "compliance_risk_escalation", category: "Compliance & Scoring Controls", label: "Critical Risk Escalation (<70%)", description: "Automatically escalates alerts when Master Site Safety Score drops into CRITICAL grade.", defaultEnabled: true },

  // 4. Attendance & Time-Tracking
  { flagKey: "attendance_auto_checkin", category: "Attendance & Time-Tracking", label: "Auto Come (Check-In)", description: "Locks daily check-in timestamp on first verified camera recognition.", defaultEnabled: true },
  { flagKey: "attendance_auto_checkout", category: "Attendance & Time-Tracking", label: "Auto Out (Check-Out)", description: "Updates check-out timestamp and live duration on subsequent/exit camera sightings.", defaultEnabled: true },
  { flagKey: "attendance_auto_absent", category: "Attendance & Time-Tracking", label: "Auto-Absent Cutoff Sweep", description: "Marks missing active roster members ABSENT after configured cutoff time on working days.", defaultEnabled: true },
  { flagKey: "attendance_late_detection", category: "Attendance & Time-Tracking", label: "Late & Early-Leave Detection", description: "Calculates exact late minutes beyond grace period and early-leave minutes before shift end.", defaultEnabled: true },
  { flagKey: "attendance_overtime_tracking", category: "Attendance & Time-Tracking", label: "Overtime Tracking", description: "Calculates overtime minutes when tracked beyond shift end + threshold.", defaultEnabled: true },

  // 5. AI Training & Self-Learning
  { flagKey: "auto_training_mode", category: "AI Training & Self-Learning", label: "Zero-Click Folder Watcher (auto_ingest/)", description: "Scans world_sentinel_outputs/auto_ingest/ every 6s for photos, videos, Word, PDF, CSV & ZIP.", defaultEnabled: true },
  { flagKey: "auto_approve_trusted", category: "AI Training & Self-Learning", label: "Auto-Approve Trusted Ingestions", description: "Automatically deploys watched-folder items into live vectors & RAG without manual queue review.", defaultEnabled: false },
  { flagKey: "auto_harvest_unknowns", category: "AI Training & Self-Learning", label: "Auto-Harvest Recurring Unknowns", description: "Crops recurring unrecognized objects from live cameras into the review queue for 1-click labeling.", defaultEnabled: false },
  { flagKey: "rag_knowledge_injection", category: "AI Training & Self-Learning", label: "RAG Knowledge Base Injection", description: "Grounds the 7-Provider AI Analyst in approved SOPs, MSDS sheets, and safety manuals.", defaultEnabled: true },

  // 6. 7 Free AI Providers & Privacy
  { flagKey: "ai_gemini", category: "7 Free AI Providers & Privacy", label: "Provider 1 — Google Gemini API", description: "Free Google AI Studio (gemini-2.5-flash) for 1M-context text & vision crop verification.", defaultEnabled: true },
  { flagKey: "ai_openrouter", category: "7 Free AI Providers & Privacy", label: "Provider 2 — OpenRouter (:free)", description: "Rotating free text & vision models via OpenRouter.", defaultEnabled: true },
  { flagKey: "ai_groq", category: "7 Free AI Providers & Privacy", label: "Provider 3 — Groq LPU", description: "Sub-second LPU inference for instant operational chat & log analytics.", defaultEnabled: true },
  { flagKey: "ai_cerebras", category: "7 Free AI Providers & Privacy", label: "Provider 4 — Cerebras WSE-3", description: "Ultra-high throughput free tier for long weekly/monthly compliance reports.", defaultEnabled: true },
  { flagKey: "ai_mistral", category: "7 Free AI Providers & Privacy", label: "Provider 5 — Mistral Experiment", description: "Permanent free tier supporting text & Pixtral vision verification.", defaultEnabled: true },
  { flagKey: "ai_github", category: "7 Free AI Providers & Privacy", label: "Provider 6 — GitHub Models", description: "100% Free GitHub Models tier (gpt-4o-mini / Llama / Phi) via free GitHub PAT.", defaultEnabled: true },
  { flagKey: "ai_ollama_local", category: "7 Free AI Providers & Privacy", label: "Provider 7 — Local Ollama (Offline)", description: "100% offline, unlimited local gemma4 / qwen2.5vl / moondream.", defaultEnabled: true },
  { flagKey: "privacy_local_only_mode", category: "7 Free AI Providers & Privacy", label: "Privacy Local-Only Mode (Zero Cloud)", description: "Locks all text & vision AI traffic strictly to Local Ollama (blocks external cloud providers).", defaultEnabled: false },

  // 7. Alerts & Automation
  { flagKey: "alerts_browser_push", category: "Alerts & Automation", label: "Browser Push Notifications", description: "Real-time desktop alerts for confirmed HIGH/CRITICAL safety & hazard violations.", defaultEnabled: true },
  { flagKey: "alerts_webhook", category: "Alerts & Automation", label: "Webhook Alert Dispatch", description: "Posts signed JSON alerts to configured external SIEM or automation webhooks.", defaultEnabled: false },
  { flagKey: "alerts_telegram_whatsapp", category: "Alerts & Automation", label: "100% Free Telegram Bot Alerts", description: "Dispatches instant violation photos and summaries via free Telegram Bot API (no paid SMS/Twilio needed).", defaultEnabled: false },
  { flagKey: "alerts_email_digest", category: "Alerts & Automation", label: "Scheduled Compliance Email Digest", description: "Generates Daily/Weekly/Monthly compliance & attendance summary digests.", defaultEnabled: false },
  { flagKey: "alerts_audio_siren", category: "Alerts & Automation", label: "Edge Audio Siren / Alarm", description: "Plays audible alarm on CRITICAL PPE, fire/smoke, chemical spill, or intrusion events.", defaultEnabled: true },
  { flagKey: "acoustic_universal_engine", category: "Domain Vision Detectors", label: "All-Types Universal Sound Detection", description: "Real-time FFT detection of gunshots, glass break, screams, sirens, alarms, gas hiss, machinery faults, barking & speech.", defaultEnabled: true },

  // 8. Own AI Model Factory
  { flagKey: "ai_own_model_priority", category: "Own AI Factory", label: "Use Custom Self-Trained AI Model First (Priority #0)", description: "Routes AI chat & live cameras to your active self-trained model before external free providers.", defaultEnabled: true },
  { flagKey: "ai_factory_auto_retrain", category: "Own AI Factory", label: "Auto-Retrain Custom Vision & LLM on 50+ Samples", description: "Automatically queues YOLO26 & Own LLM retraining when 50+ new training items are approved.", defaultEnabled: false },
  { flagKey: "ai_factory_onnx_export", category: "Own AI Factory", label: "Auto-Export Trained YOLO26 Models to ONNX / OpenVINO", description: "Exports fine-tuned YOLO26 weights to fast ONNX/OpenVINO automatically after training.", defaultEnabled: true },

  // 9. Autonomous Cyber Self-Defense Shield
  { flagKey: "cyber_waf_active", category: "Cyber Defense", label: "Active WAF (SQLi, XSS, Traversal & Command Injection)", description: "Inspects incoming requests and blocks OWASP injection payloads automatically.", defaultEnabled: true },
  { flagKey: "cyber_ip_autoban", category: "Cyber Defense", label: "Auto-Quarantine Attacking IPs on Strikes", description: "Temporarily or permanently quarantines IPs exceeding rate limits or triggering WAF/Honeypot.", defaultEnabled: true },
  { flagKey: "cyber_prompt_firewall", category: "Cyber Defense", label: "OWASP LLM01:2026 Prompt Injection & RAG Firewall", description: "Blocks prompt jailbreaks, Unicode smuggling, Markdown image exfiltration & RAG poisoning.", defaultEnabled: true },
  { flagKey: "cyber_honeypot_trap", category: "Cyber Defense", label: "Active Honeypot Decoy Trap (/api/admin-debug)", description: "Permanently quarantines reconnaissance scanners hitting decoy endpoints.", defaultEnabled: true },
  { flagKey: "cyber_stream_antispoof", category: "Cyber Defense", label: "Camera Anti-Spoof (Frozen/Loop Replay & Blinding)", description: "Uses 64-bit dHash & variance checks to catch lens blinding and looped CCTV spoofing.", defaultEnabled: true },
  { flagKey: "cyber_lockdown_mode", category: "Cyber Defense", label: "EMERGENCY DEFCON-1 LOCKDOWN (Admin-Only + Local AI)", description: "Locks platform to Admin-only access and routes AI strictly to Local Ollama.", defaultEnabled: false },

  // 10. 10x AI Predictive Intelligence
  { flagKey: "predict_ttc_collision", category: "10x AI Predictions", label: "Real-Time Physics Time-to-Collision (TTC) Predictor", description: "Predicts vehicle/worker/animal collisions 2–6 seconds before impact.", defaultEnabled: true },
  { flagKey: "predict_compliance_forecast", category: "10x AI Predictions", label: "Next-24h & 7-Day Compliance Drop Forecaster", description: "EWMA & seasonality forecasting for Traffic, PPE, Chemical, Animal & Hazard compliance.", defaultEnabled: true },
  { flagKey: "predict_absenteeism_ai", category: "10x AI Predictions", label: "Predictive Absenteeism, Late Drift & DEFCON Engine", description: "Forecasts tomorrow's absence probability per member and cyber surge DEFCON level.", defaultEnabled: true },

  // 11. Omni-Acoustic & Audio-Visual AI (8 live toggles)
  { flagKey: "sound_engine_active", category: "Omni-Acoustic & Audio-Visual AI", label: "Dual-Branch Omni-Acoustic Engine", description: "Activates raw environmental SED (Branch A) + neural denoised speech (Branch B).", defaultEnabled: true },
  { flagKey: "sound_open_vocab_clap", category: "Omni-Acoustic & Audio-Visual AI", label: "Open-Vocabulary Zero-Shot CLAP Prompts", description: "Detects any custom typed sound prompt in real time without retraining.", defaultEnabled: true },
  { flagKey: "sound_neural_denoise_speech", category: "Omni-Acoustic & Audio-Visual AI", label: "Branch B Neural/Spectral Speech Denoising", description: "Cleans factory/storm noise strictly on the speech branch without suppressing alarms.", defaultEnabled: true },
  { flagKey: "sound_whisper_emergency_asr", category: "Omni-Acoustic & Audio-Visual AI", label: "Multilingual Whisper & Emergency Keywords", description: "Offline transcription + emergency keyword spotting (help, fire, bachao, aag, chor).", defaultEnabled: true },
  { flagKey: "sound_voiceprint_biometrics", category: "Omni-Acoustic & Audio-Visual AI", label: "Multi-Speaker Diarization & Voiceprints", description: "Matches speakers to roster_members via 128-D voiceprints in FAISS/NumPy index.", defaultEnabled: true },
  { flagKey: "sound_industrial_anomaly_ml", category: "Omni-Acoustic & Audio-Visual AI", label: "Unsupervised Industrial Anomaly Detection", description: "Learns per-zone operating noise baselines to predict bearing/valve/motor faults early.", defaultEnabled: true },
  { flagKey: "sound_audio_visual_fusion", category: "Omni-Acoustic & Audio-Visual AI", label: "Audio-Visual Sensor Fusion (±3s Window)", description: "Fuses sound detections with camera detections for high-trust confirmed alerts.", defaultEnabled: true },
  { flagKey: "sound_cyber_antispoof_guard", category: "Omni-Acoustic & Audio-Visual AI", label: "Audio Tamper, Jamming & Deepfake Guard", description: "Flags mic cuts, white-noise/ultrasonic jammers & replay spoofs into Cyber Shield.", defaultEnabled: true },
  { flagKey: "age_gender_estimation", category: "Domain Vision Detectors", label: "Estimated Age & Gender Presentation", description: "Admin switch to enable/disable estimated age range, life stage and gender presentation (marked 'Not sure' below threshold).", defaultEnabled: true },
];

/** Idempotently ensures all 37 default flags exist in PostgreSQL. */
export async function ensureFeatureFlags(): Promise<FeatureFlagRow[]> {
  const existing = await db.select().from(featureFlags);
  const existingKeys = new Set(existing.map((r) => r.flagKey));
  const missing = DEFAULT_FEATURE_FLAGS.filter((spec) => !existingKeys.has(spec.flagKey));

  if (missing.length > 0) {
    await db
      .insert(featureFlags)
      .values(
        missing.map((spec) => ({
          flagKey: spec.flagKey,
          category: spec.category,
          label: spec.label,
          description: spec.description,
          enabled: spec.defaultEnabled,
          updatedBy: "System",
        })),
      )
      .onConflictDoNothing();
    return db.select().from(featureFlags);
  }
  return existing;
}

export async function getFlagMap(): Promise<Record<string, boolean>> {
  const rows = await ensureFeatureFlags();
  const map: Record<string, boolean> = {};
  for (const row of rows) map[row.flagKey] = row.enabled;
  return map;
}

export async function isFlagEnabled(flagKey: string, fallback = true): Promise<boolean> {
  const rows = await db
    .select({ enabled: featureFlags.enabled })
    .from(featureFlags)
    .where(eq(featureFlags.flagKey, flagKey))
    .limit(1);
  if (!rows[0]) {
    const spec = DEFAULT_FEATURE_FLAGS.find((s) => s.flagKey === flagKey);
    return spec ? spec.defaultEnabled : fallback;
  }
  return rows[0].enabled;
}

/** Keeps legacy moduleToggles row mirrored when core domain flags change. */
export async function syncLegacyModuleToggles(flagKey: string, enabled: boolean, actor: string): Promise<void> {
  const patch: Record<string, unknown> = { updatedBy: actor, updatedAt: new Date() };
  if (flagKey === "student_attendance") patch.studentAttendance = enabled;
  else if (flagKey === "ppe_safety_engine") patch.ppeSafety = enabled;
  else return;

  await db.update(moduleToggles).set(patch).where(eq(moduleToggles.id, 1)).catch(() => undefined);
}

/**
 * Hot-syncs all live feature flags, custom classes, face vectors, and Layer-7
 * hard-negative suppressors to the Python Vision Bridge (`POST /sync-config`)
 * with zero camera restart required.
 */
export async function syncConfigToVisionBridge(): Promise<{ synced: boolean; endpoint: string; error?: string }> {
  const baseUrl = (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(
    /\/$/,
    "",
  );
  const secret = process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "";

  const [flags, vectors, negatives] = await Promise.all([
    getFlagMap(),
    db.select().from(learningVectors).where(eq(learningVectors.active, true)),
    db.select().from(hardNegatives),
  ]);

  const customClasses = Array.from(
    new Set(
      vectors
        .filter((v) => v.category !== "face")
        .map((v) => v.label.toLowerCase()),
    ),
  );
  const faceEmbeddings = vectors
    .filter((v) => v.category === "face")
    .map((v) => ({
      id: v.id,
      code: v.label.replace(/^face:/i, ""),
      name: v.displayName,
      embedding: v.embeddingJson,
    }));

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${baseUrl}/sync-config`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { "X-Service-Secret": secret } : {}),
      },
      body: JSON.stringify({
        flags,
        classes: customClasses,
        face_embeddings: faceEmbeddings,
        hard_negatives: negatives.map((n) => ({
          id: n.id,
          camera_name: n.cameraName,
          label: n.label,
          bbox: n.bboxJson,
          vector: n.vectorJson,
        })),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { synced: false, endpoint: baseUrl, error: `HTTP ${res.status}` };
    }
    return { synced: true, endpoint: baseUrl };
  } catch (err) {
    return {
      synced: false,
      endpoint: baseUrl,
      error: err instanceof Error ? err.message : "Vision bridge offline",
    };
  }
}
