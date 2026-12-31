"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useState } from "react";
import {
  Crosshair,
  FileText,
  ImagePlus,
  Loader2,
  Radar,
  ScanFace,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  AlertTriangle,
  CheckCircle2,
  Eye,
} from "lucide-react";
import { Banner, Chip, EmptyState, Field, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

type ScanPreset = "fast" | "custom" | "universal";

interface ScannedFace {
  index: number;
  entity_id: string;
  name: string;
  role_or_subcategory?: string;
  status: string;
  match_pct: number;
  similarity: number;
  box: number[];
  ref_image?: string;
  crop_base64?: string;
  demographics?: {
    enabled?: boolean;
    gender_label?: string;
    male_prob_pct?: number;
    female_prob_pct?: number;
    gender_confidence_pct?: number;
    category?: string;
    estimated_age?: number | null;
    estimated_age_range?: string;
    age_confidence_pct?: number;
    label?: string;
  };
}

interface ScannedDet {
  label: string;
  confidence: number;
  confidence_pct: number;
  box: number[];
  category: string;
}

interface WatchTarget {
  target_id: string;
  label: string;
  notes?: string;
  thumb_base64?: string;
  created_at?: string;
}

interface ScanPhotoResult {
  ok: boolean;
  preset?: string;
  model?: string;
  backend?: string;
  device?: string;
  face_engine?: string;
  face_engine_ready?: boolean;
  inference_ms?: number;
  annotated_base64?: string;
  faces_detected?: number;
  faces_identified?: number;
  faces?: ScannedFace[];
  detections?: ScannedDet[];
  watch_hits?: Array<{ target_id: string; label: string; match_pct: number }>;
  ppe_summary?: {
    scores?: Record<string, number>;
    persons_count?: number;
    ppe_items_found?: ScannedDet[];
    events?: Array<{ rule: string; status: string; confidence_pct: number; detail: string }>;
  };
  error?: string;
}

interface PdfPortrait {
  index: number;
  page: number;
  name: string;
  width: number;
  height: number;
  quality?: { ok?: boolean; issues?: string[]; blur_score?: number; brightness?: number; face_count?: number };
  faces?: ScannedFace[];
  image_base64: string;
}

interface PdfScanResult {
  ok: boolean;
  filename?: string;
  pages?: number;
  text_preview?: string;
  fields?: {
    full_name: string;
    member_id: string;
    email: string;
    phone: string;
    role: string;
    department: string;
  };
  rules?: string[];
  portraits?: PdfPortrait[];
  portrait_count?: number;
  existing_match?: { entity_id: string; name: string; match_pct: number } | null;
  error?: string;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export function ScanPhotoScreen({
  canManage = false,
  onOpenLive,
}: {
  canManage?: boolean;
  onOpenLive?: () => void;
}) {
  const [mode, setMode] = useState<"photo" | "pdf">("photo");
  const [preset, setPreset] = useState<ScanPreset>("universal");
  const [customClasses, setCustomClasses] = useState("helmet, safety vest, mobile phone, laptop");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [photoResult, setPhotoResult] = useState<ScanPhotoResult | null>(null);
  const [batchResults, setBatchResults] = useState<Array<{ filename: string; result: ScanPhotoResult }>>([]);
  const [activeBatchIdx, setActiveBatchIdx] = useState(0);
  const [pdfResult, setPdfResult] = useState<PdfScanResult | null>(null);
  const [selectedPortraitIdx, setSelectedPortraitIdx] = useState(0);
  const [enrollForm, setEnrollForm] = useState({
    fullName: "",
    memberId: "",
    role: "student",
    department: "",
    email: "",
    phone: "",
    consent: true,
  });
  const [enrolling, setEnrolling] = useState(false);

  const [watchTargets, setWatchTargets] = useState<WatchTarget[]>([]);
  const [watchBusy, setWatchBusy] = useState(false);

  const loadWatchlist = useCallback(async () => {
    try {
      const res = await fetch("/api/universal/gallery/watch-targets", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { targets?: WatchTarget[] };
        setWatchTargets(d.targets ?? []);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadWatchlist(), 0);
    return () => clearTimeout(t);
  }, [loadWatchlist]);

  const runPhotoScan = async (payload: { image_base64?: string; sample?: string }) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const extras =
        preset === "custom"
          ? customClasses
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const res = await fetch("/api/universal/scan/photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, preset, extra_classes: extras, conf: 0.28 }),
      });
      const data = (await res.json().catch(() => ({}))) as ScanPhotoResult;
      if (!res.ok || !data.ok) {
        setError(data.error || `Photo scan failed (HTTP ${res.status}). Ensure Python Vision Bridge is online on port 8001.`);
        return;
      }
      setPhotoResult(data);
      setNotice(
        `Scanned in ${data.inference_ms ?? 0} ms — ${data.faces_detected ?? 0} face(s) (${data.faces_identified ?? 0} matched) and ${data.detections?.length ?? 0} object(s).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach Vision Bridge.");
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (files.length === 1) {
      setBatchResults([]);
      setActiveBatchIdx(0);
      const dataUrl = await fileToDataUrl(files[0]!);
      await runPhotoScan({ image_base64: dataUrl });
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const extras =
        preset === "custom"
          ? customClasses
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const collected: Array<{ filename: string; result: ScanPhotoResult }> = [];
      for (const f of files) {
        const dataUrl = await fileToDataUrl(f);
        const res = await fetch("/api/universal/scan/photo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_base64: dataUrl, preset, extra_classes: extras, conf: 0.28 }),
        });
        const data = (await res.json().catch(() => ({}))) as ScanPhotoResult;
        if (res.ok && data.ok) {
          collected.push({ filename: f.name, result: data });
        }
      }
      if (collected.length === 0) {
        setError("None of the uploaded photos could be scanned. Ensure Vision Bridge is online on port 8001.");
        return;
      }
      setBatchResults(collected);
      setActiveBatchIdx(0);
      setPhotoResult(collected[0]!.result);
      setNotice(`Batch scanned ${collected.length}/${files.length} photos successfully.`);
    } finally {
      setBusy(false);
    }
  };

  const handlePdfUpload = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await fetch("/api/universal/scan/pdf-cv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content_base64: dataUrl, filename: file.name }),
      });
      const data = (await res.json().catch(() => ({}))) as PdfScanResult;
      if (!res.ok || !data.ok) {
        setError(data.error || `PDF/CV extraction failed (HTTP ${res.status}).`);
        return;
      }
      setPdfResult(data);
      setSelectedPortraitIdx(0);
      setEnrollForm((prev) => ({
        ...prev,
        fullName: data.fields?.full_name || data.existing_match?.name || "",
        memberId: data.fields?.member_id || data.existing_match?.entity_id || "",
        role: data.fields?.role || "student",
        department: data.fields?.department || "",
        email: data.fields?.email || "",
        phone: data.fields?.phone || "",
      }));
      setNotice(
        `Extracted ${data.pages ?? 0} page(s), ${data.portrait_count ?? 0} portrait(s), and ${data.rules?.length ?? 0} rule line(s) from ${data.filename}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "PDF/CV upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const watchPersonOnLive = async (label: string, imageBase64: string, notes = "") => {
    if (!canManage) {
      setError("Control or Administration permission is required to add a live camera target.");
      return;
    }
    if (!imageBase64) {
      setError("No face crop available for this person.");
      return;
    }
    setWatchBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/universal/gallery/watch-target", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, image_base64: imageBase64, notes }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; target?: WatchTarget };
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not add target to live camera watchlist.");
        return;
      }
      setNotice(`Watching "${data.target?.label || label}" across all live cameras.`);
      await loadWatchlist();
    } finally {
      setWatchBusy(false);
    }
  };

  const removeWatchTarget = async (targetId: string) => {
    await fetch(`/api/universal/gallery/watch-targets/${encodeURIComponent(targetId)}`, {
      method: "DELETE",
    }).catch(() => undefined);
    await loadWatchlist();
  };

  const enrollFromPdf = async () => {
    if (!canManage) {
      setError("Control or Administration permission is required to enroll people.");
      return;
    }
    const portrait = pdfResult?.portraits?.[selectedPortraitIdx];
    if (!enrollForm.fullName.trim() || !enrollForm.memberId.trim()) {
      setError("Please confirm Full Name and ID before enrolling.");
      return;
    }
    if (!enrollForm.consent) {
      setError("Consent checkbox must be checked before enabling face recognition.");
      return;
    }
    if (!portrait) {
      setError("No portrait image extracted from this PDF to embed.");
      return;
    }

    setEnrolling(true);
    setError(null);
    try {
      const rosterRes = await fetch("/api/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberCode: enrollForm.memberId.trim(),
          fullName: enrollForm.fullName.trim(),
          role: enrollForm.role,
          department: enrollForm.department.trim() || "PDF Import",
          consentGiven: true,
        }),
      });
      if (!rosterRes.ok) {
        const errD = (await rosterRes.json().catch(() => ({}))) as { error?: string };
        setError(errD.error || `Roster save failed (HTTP ${rosterRes.status}).`);
        return;
      }

      const galRes = await fetch("/api/universal/gallery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity_id: enrollForm.memberId.trim(),
          full_name: enrollForm.fullName.trim(),
          category: "person",
          role_or_subcategory: enrollForm.role,
          department_or_branch: enrollForm.department.trim() || "PDF Import",
          consent_given: true,
          image_base64: portrait.image_base64,
          image_filename: portrait.name,
        }),
      });
      const galData = (await galRes.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!galRes.ok || !galData.ok) {
        setError(galData.error || "Roster saved, but face embedding failed.");
        return;
      }
      setNotice(`Enrolled "${enrollForm.fullName}" (${enrollForm.memberId}) with 512-D ArcFace embedding. Live cameras will recognize them immediately.`);
    } finally {
      setEnrolling(false);
    }
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Scan Photo / PDF (No Camera Needed)"
        subtitle="Unified InsightFace 512-D + YOLO26/Open-Vocab + PPE compliance check from any single photo, group photo, or CV/PDF document."
        icon={<ScanFace className="w-4 h-4 text-cyan-500" aria-hidden="true" />}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode("photo")}
              className={mode === "photo" ? buttonPrimary : buttonGhost}
            >
              <ImagePlus className="w-3.5 h-3.5" /> Photo Scan
            </button>
            <button
              type="button"
              onClick={() => setMode("pdf")}
              className={mode === "pdf" ? buttonPrimary : buttonGhost}
            >
              <FileText className="w-3.5 h-3.5" /> PDF / CV Extract
            </button>
          </div>
        }
      >
        {mode === "photo" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-secondary-token mr-1">Speed Preset:</span>
                {(
                  [
                    { id: "fast", label: "Live Fast" },
                    { id: "custom", label: "Custom Search" },
                    { id: "universal", label: "Universal Master Photo" },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPreset(p.id)}
                    className={preset === p.id ? buttonPrimary : buttonGhost}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className={`${buttonPrimary} cursor-pointer`}>
                  <Upload className="w-3.5 h-3.5" />
                  {busy ? "Scanning…" : "Upload 1 or More Photos"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    disabled={busy}
                    onChange={(e) => {
                      void handlePhotoUpload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runPhotoScan({ sample: "IMG_0472" })}
                  className={buttonGhost}
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5 text-emerald-500" />}
                  Test IMG_0472 Group Photo
                </button>
              </div>
            </div>

            {preset === "custom" && (
              <Field label="Custom objects to detect (comma-separated, zero training)">
                <input
                  value={customClasses}
                  onChange={(e) => setCustomClasses(e.target.value)}
                  placeholder="helmet, safety vest, fire extinguisher, ID card, phone"
                  className={inputClass}
                />
              </Field>
            )}
            {batchResults.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-token">
                <span className="text-[10.5px] font-bold text-secondary-token mr-1">Batch Photos:</span>
                {batchResults.map((br, idx) => (
                  <button
                    key={`${br.filename}-${idx}`}
                    type="button"
                    onClick={() => {
                      setActiveBatchIdx(idx);
                      setPhotoResult(br.result);
                    }}
                    className={idx === activeBatchIdx ? buttonPrimary : buttonGhost}
                  >
                    {br.filename} ({br.result.faces_detected ?? 0}F / {br.result.detections?.length ?? 0}O)
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-secondary-token max-w-xl">
              Upload any student/staff CV or policy PDF. Extracts structured text fields (Name, ID, Role, Department, Email, Phone), PPE rule lines, and embedded portrait photos with quality verification.
            </p>
            <label className={`${buttonPrimary} cursor-pointer`}>
              <Upload className="w-3.5 h-3.5" />
              {busy ? "Extracting…" : "Upload PDF / CV"}
              <input
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  void handlePdfUpload(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        )}
      </Panel>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      {/* Active Photo Scan Output */}
      {mode === "photo" && photoResult && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Panel
            className="lg:col-span-7"
            title="Annotated Detection Result"
            subtitle={`${photoResult.model || "YOLO26"} · ${photoResult.device || "cpu"} · ${photoResult.face_engine || "InsightFace"} · ${photoResult.inference_ms ?? 0} ms`}
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <Chip tone="emerald">{photoResult.faces_identified ?? 0}/{photoResult.faces_detected ?? 0} Matched</Chip>
                <Chip tone="cyan">{photoResult.detections?.length ?? 0} Objects</Chip>
              </div>
            }
          >
            {photoResult.annotated_base64 ? (
              <div className="overflow-hidden rounded-xl border border-token bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoResult.annotated_base64} alt="Annotated photo scan result" className="w-full h-auto max-h-96 object-contain mx-auto" />
              </div>
            ) : (
              <EmptyState title="No image returned" hint="Upload a JPG, PNG, or WEBP photo to inspect detections." />
            )}

            {/* PPE Summary Strip */}
            <div className="mt-4 surface-elevated rounded-xl p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-primary-token">
                  <ShieldCheck className="w-4 h-4 text-emerald-500" /> PPE &amp; Compliance Summary
                </span>
                <Chip tone={(photoResult.ppe_summary?.events?.length ?? 0) > 0 ? "amber" : "emerald"}>
                  {(photoResult.ppe_summary?.events?.length ?? 0) > 0 ? "Possible violation — needs review" : "No PPE violations flagged"}
                </Chip>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <Chip tone="neutral">Persons: {photoResult.ppe_summary?.persons_count ?? 0}</Chip>
                <Chip tone="emerald">PPE Items Detected: {photoResult.ppe_summary?.ppe_items_found?.length ?? 0}</Chip>
                {(photoResult.watch_hits?.length ?? 0) > 0 && (
                  <Chip tone="red">Watchlist Hits: {photoResult.watch_hits?.length}</Chip>
                )}
              </div>
              {photoResult.ppe_summary?.events && photoResult.ppe_summary.events.length > 0 && (
                <ul className="text-[11px] text-amber-500 space-y-1 pt-1">
                  {photoResult.ppe_summary.events.map((ev, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span><strong>{ev.rule}:</strong> {ev.status} ({ev.confidence_pct}%)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>

          <div className="lg:col-span-5 space-y-4">
            <Panel title="Side-by-Side Face Matches" subtitle="Uploaded crop compared against enrolled database reference photo.">
              {(photoResult.faces?.length ?? 0) === 0 ? (
                <EmptyState title="No faces detected" hint="Try a clearer front-facing photo or Universal Master Photo preset." />
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {photoResult.faces?.map((f) => {
                    const matched = f.status === "Identified";
                    return (
                      <div key={f.index} className="surface-elevated rounded-xl p-3 flex flex-col gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="text-center shrink-0">
                            {f.crop_base64 ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img src={f.crop_base64} alt="Uploaded face crop" className="w-12 h-12 rounded-lg object-cover border border-token" />
                            ) : (
                              <div className="w-12 h-12 rounded-lg border border-token flex items-center justify-center text-[10px] text-muted-token">Crop</div>
                            )}
                            <p className="text-[9px] text-muted-token mt-0.5">Uploaded</p>
                          </div>
                          {matched && f.ref_image && (
                            <div className="text-center shrink-0">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={f.ref_image} alt="Matched reference" className="w-12 h-12 rounded-lg object-cover border border-emerald-500/60" />
                              <p className="text-[9px] text-emerald-500 mt-0.5">Matched</p>
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-primary-token truncate">
                              {matched ? f.name : "Unknown Person"}
                            </p>
                            <p className="text-[10.5px] text-secondary-token truncate">
                              {matched ? `${f.entity_id} · ${f.role_or_subcategory || "Enrolled"}` : "Not in consented gallery"}
                            </p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              <Chip tone={matched ? "emerald" : "amber"}>{f.match_pct}% match</Chip>
                              {f.demographics?.enabled && f.demographics?.label && (
                                <Chip tone="cyan">{f.demographics.label}</Chip>
                              )}
                              {f.demographics?.enabled && typeof f.demographics.male_prob_pct === "number" && (
                                <Chip tone="neutral">
                                  M {f.demographics.male_prob_pct}% / F {f.demographics.female_prob_pct}%
                                </Chip>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={watchBusy || !f.crop_base64}
                            onClick={() =>
                              void watchPersonOnLive(
                                matched ? `${f.name} (${f.entity_id})` : `Unknown Face #${f.index + 1}`,
                                f.crop_base64 || "",
                                "Added from Scan Photo",
                              )
                            }
                            className={buttonGhost}
                          >
                            <Crosshair className="w-3 h-3 text-cyan-500" />
                            Track on All Live Cameras
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel title="Detected Objects &amp; PPE" subtitle="Exact model confidence percentages.">
              {(photoResult.detections?.length ?? 0) === 0 ? (
                <EmptyState title="No objects detected" hint="Switch to Universal Master Photo or lower confidence threshold." />
              ) : (
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                      <tr>
                        <th className="py-1.5 pr-2">Label</th>
                        <th className="py-1.5 pr-2">Category</th>
                        <th className="py-1.5 text-right">Conf %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-500/15">
                      {photoResult.detections?.map((d, i) => (
                        <tr key={`${d.label}-${i}`}>
                          <td className="py-1.5 pr-2 font-semibold capitalize">{d.label}</td>
                          <td className="py-1.5 pr-2 text-secondary-token">{d.category}</td>
                          <td className="py-1.5 text-right font-mono font-bold text-cyan-500">{d.confidence_pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {/* Active PDF/CV Extraction Output */}
      {mode === "pdf" && pdfResult && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Panel
            className="lg:col-span-6"
            title="Extracted Portraits"
            subtitle={`${pdfResult.filename} · ${pdfResult.pages ?? 0} page(s) · ${pdfResult.portrait_count ?? 0} image(s) found`}
          >
            {(pdfResult.portraits?.length ?? 0) === 0 ? (
              <EmptyState title="No embedded portrait found" hint="This PDF may be text-only or scanned at low resolution. You can still review extracted rules and text fields on the right." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {pdfResult.portraits?.map((p) => {
                  const selected = p.index === selectedPortraitIdx;
                  const qOk = Boolean(p.quality?.ok);
                  return (
                    <button
                      key={p.index}
                      type="button"
                      onClick={() => setSelectedPortraitIdx(p.index)}
                      className={`text-left rounded-xl border p-2.5 space-y-2 transition-colors ${
                        selected ? "border-cyan-500 bg-cyan-500/10" : "border-token surface-elevated"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.image_base64} alt={p.name} className="w-full h-36 object-contain rounded-lg bg-black/40" />
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10.5px] font-mono truncate">Page {p.page} · {p.width}x{p.height}</span>
                        <Chip tone={qOk ? "emerald" : "amber"}>{qOk ? "Quality OK" : "Check"}</Chip>
                      </div>
                      {!qOk && p.quality?.issues && p.quality.issues.length > 0 && (
                        <p className="text-[10px] text-amber-500">{p.quality.issues[0]}</p>
                      )}
                      {p.faces && p.faces[0]?.status === "Identified" && (
                        <p className="text-[10px] text-emerald-500 font-semibold flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Existing match: {p.faces[0].name} ({p.faces[0].match_pct}%)
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel
            className="lg:col-span-6"
            title="Extracted Details &amp; 1-Click Enrol"
            subtitle="Verify parsed fields and immediately enable live camera recognition."
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Full Name">
                <input value={enrollForm.fullName} onChange={(e) => setEnrollForm((p) => ({ ...p, fullName: e.target.value }))} className={inputClass} />
              </Field>
              <Field label="ID / Roll / SAP / Employee ID">
                <input value={enrollForm.memberId} onChange={(e) => setEnrollForm((p) => ({ ...p, memberId: e.target.value }))} className={inputClass} />
              </Field>
              <Field label="Role">
                <select value={enrollForm.role} onChange={(e) => setEnrollForm((p) => ({ ...p, role: e.target.value }))} className={inputClass}>
                  <option value="student">Student</option>
                  <option value="staff">Staff / Office</option>
                  <option value="worker">Worker</option>
                  <option value="visitor">Visitor</option>
                </select>
              </Field>
              <Field label="Department / Group">
                <input value={enrollForm.department} onChange={(e) => setEnrollForm((p) => ({ ...p, department: e.target.value }))} className={inputClass} />
              </Field>
              <Field label="Email (extracted)">
                <input value={enrollForm.email} onChange={(e) => setEnrollForm((p) => ({ ...p, email: e.target.value }))} className={inputClass} />
              </Field>
              <Field label="Phone (extracted)">
                <input value={enrollForm.phone} onChange={(e) => setEnrollForm((p) => ({ ...p, phone: e.target.value }))} className={inputClass} />
              </Field>
            </div>

            <label className="mt-3 flex items-center gap-2 text-xs text-secondary-token cursor-pointer">
              <input
                type="checkbox"
                checked={enrollForm.consent}
                onChange={(e) => setEnrollForm((p) => ({ ...p, consent: e.target.checked }))}
                className="accent-cyan-500 w-4 h-4"
              />
              Consent granted for face recognition enrolment
            </label>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={enrolling || !canManage || (pdfResult.portraits?.length ?? 0) === 0}
                onClick={() => void enrollFromPdf()}
                className={buttonPrimary}
              >
                {enrolling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                Enroll Person Now
              </button>
              <button
                type="button"
                disabled={watchBusy || (pdfResult.portraits?.length ?? 0) === 0}
                onClick={() => {
                  const pr = pdfResult.portraits?.[selectedPortraitIdx];
                  if (pr) {
                    void watchPersonOnLive(
                      enrollForm.fullName || pdfResult.filename || "PDF Target",
                      pr.image_base64,
                      "Added from PDF/CV",
                    );
                  }
                }}
                className={buttonGhost}
              >
                <Crosshair className="w-3.5 h-3.5 text-cyan-500" />
                Track on All Live Cameras
              </button>
            </div>

            {(pdfResult.rules?.length ?? 0) > 0 && (
              <div className="mt-4 pt-3 border-t border-token">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-token mb-1.5">
                  Candidate PPE / Policy Rules Found ({pdfResult.rules?.length})
                </p>
                <ul className="space-y-1 text-[11px] text-secondary-token max-h-40 overflow-y-auto">
                  {pdfResult.rules?.map((r, i) => (
                    <li key={i} className="rounded-lg border border-token px-2.5 py-1">{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* Active Live Camera Target Watchlist */}
      <Panel
        title="Live Camera Target Watchlist"
        subtitle="Any live camera running in Live View automatically alerts when one of these target faces appears."
        icon={<Crosshair className="w-4 h-4 text-red-500" aria-hidden="true" />}
        actions={
          onOpenLive ? (
            <button type="button" onClick={onOpenLive} className={buttonGhost}>
              <Eye className="w-3.5 h-3.5" /> Open Live View
            </button>
          ) : null
        }
      >
        {watchTargets.length === 0 ? (
          <EmptyState
            title="No active target watches"
            hint="Scan a photo or PDF above and click 'Find on Live Camera' to track a person across live feeds."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {watchTargets.map((t) => (
              <div key={t.target_id} className="surface-elevated rounded-xl p-2.5 flex items-center gap-2.5">
                {t.thumb_base64 ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={t.thumb_base64} alt={t.label} className="w-11 h-11 rounded-lg object-cover border border-red-500/40 shrink-0" />
                ) : (
                  <div className="w-11 h-11 rounded-lg border border-token flex items-center justify-center text-[10px] text-muted-token shrink-0">Face</div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold truncate">{t.label}</p>
                  <p className="text-[10px] font-mono text-muted-token">{t.target_id}</p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    aria-label={`Remove ${t.label}`}
                    onClick={() => void removeWatchTarget(t.target_id)}
                    className={buttonDanger}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
