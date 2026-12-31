"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Camera,
  CheckCircle2,
  Database,
  Download,
  FileArchive,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
} from "lucide-react";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface GalleryEntity {
  id: number;
  entity_id: string;
  full_name: string;
  category: string;
  role_or_subcategory: string;
  department_or_branch: string;
  status: string;
  notes: string;
  primary_image: string;
  ref_url: string;
  pose_count: number;
  has_embedding: boolean;
  updated_at: string;
}

interface IndexedFileItem {
  id: number;
  filename: string;
  file_type: string;
  extension: string;
  size_bytes: number;
  status: string;
  summary: string;
  items_count: number;
  created_at: string;
}

interface CropDetection {
  index: number;
  label: string;
  name: string;
  entity_id: string;
  category_key: string;
  role_or_subcategory: string;
  status: string;
  ambiguous?: boolean;
  confidence: number;
  upscaled: boolean;
  visibility_tag?: string;
  visibility_badge?: string;
  range_zone?: string;
  ref_image: string;
  crop_base64: string;
  bbox_norm: number[];
}

interface LogEntry {
  id: number;
  timestamp: string;
  camera_name: string;
  camera_type: string;
  category: string;
  entity_id: string;
  name: string;
  role_or_subcategory: string;
  confidence: number;
  quality_badge: string;
  ref_image_path: string;
}

interface CategoriesPayload {
  category_colors: Record<string, { hex: string; label: string }>;
  categories: Record<string, { label: string; color_key: string; groups: Record<string, string[]> }>;
  workplace_roles: string[];
  active_classes: string[];
}

interface VisionSettingsState {
  auto_enhance_low_quality: boolean;
  enable_4k_tiling: boolean;
  similarity_threshold: number;
  conf_threshold: number;
  nms_threshold: number;
  precision_mode?: "balanced" | "ultra_accurate";
  weather_mode?: "auto" | "storm_extreme" | "off";
  weather_strength?: number;
  range_priority?: "all_ranges" | "close_up" | "mid_range" | "long_range";
  enable_tta?: boolean;
  margin_gap?: number;
  enable_stabilizer?: boolean;
  face_engine?: string;
  vector_index?: string;
}

interface EnsembleState {
  primary_model: string;
  ensemble_enabled: boolean;
  complementary_models: string[];
  weights: Record<string, number>;
  overlays: { seg: boolean; pose: boolean; obb: boolean; cls: boolean };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export function UniversalIdentityHubPanel({ canManage }: { canManage: boolean }) {
  const [subTab, setSubTab] = useState<"gallery" | "inspector" | "vocab" | "logs" | "settings">("gallery");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Gallery & Smart All-Format Upload state
  const [entities, setEntities] = useState<GalleryEntity[]>([]);
  const [indexedFiles, setIndexedFiles] = useState<IndexedFileItem[]>([]);
  const [engineMeta, setEngineMeta] = useState<{ face_engine?: string; vector_index?: string }>({});
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [uploadResults, setUploadResults] = useState<Array<{ filename: string; status: string; file_type: string; summary: string; magic_ok?: boolean }>>([]);
  const [reidHops, setReidHops] = useState<Array<{ id: number; entity_id: string; full_name: string; camera_name: string; zone_name: string; seen_at: string; dwell_sec: number }>>([]);
  const [alQueue, setAlQueue] = useState<Array<{ id: number; camera_name: string; predicted_label: string; confidence: number; status: string }>>([]);
  const [autoEnrollOnUpload, setAutoEnrollOnUpload] = useState(true);
  const [uploadCategory, setUploadCategory] = useState("person");
  const [newEntityId, setNewEntityId] = useState("");
  const [newEntityName, setNewEntityName] = useState("");
  const [newEntityRole, setNewEntityRole] = useState("Student");

  // 4K / Low-Quality Inspector state
  const [inspectorData, setInspectorData] = useState<{
    quality: { width: number; height: number; resolution_tier: string; quality_badge: string; brightness: number; blur_score: number };
    weather?: { condition: string; mode: string; applied_filters?: string[]; mean_luma?: number; rain_streak_score?: number };
    zone_meta?: { zones_run?: string[]; stage2_verified?: number; tta_enabled?: boolean; stage1_conf?: number };
    enhancements_applied: string[];
    tiles_scanned: number;
    annotated_base64: string;
    detections: CropDetection[];
  } | null>(null);
  const [cropDrafts, setCropDrafts] = useState<Record<number, { name: string; id: string; category: string; role: string }>>({});

  // Categories & Dynamic Vocabulary state
  const [catData, setCatData] = useState<CategoriesPayload | null>(null);
  const [vocabInput, setVocabInput] = useState("");

  // Logs state
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logSearch, setLogSearch] = useState("");
  const [logCat, setLogCat] = useState("all");

  // Vision Settings & Local Cameras
  const [vSettings, setVSettings] = useState<VisionSettingsState>({
    auto_enhance_low_quality: true,
    enable_4k_tiling: true,
    similarity_threshold: 0.72,
    conf_threshold: 0.28,
    nms_threshold: 0.45,
  });
  const [localCams, setLocalCams] = useState<Array<{ index: number; width: number; height: number; label: string }>>([]);
  const [editingEntity, setEditingEntity] = useState<GalleryEntity | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editDept, setEditDept] = useState("");
  const [editStatus, setEditStatus] = useState("active");
  const [pendingPoseFiles, setPendingPoseFiles] = useState<Array<{ name: string; file: File; previewUrl: string }>>([]);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});
  const [ensemble, setEnsemble] = useState<EnsembleState>({
    primary_model: "yolo26l.pt",
    ensemble_enabled: false,
    complementary_models: ["yolo11n.pt"],
    weights: { yolo26: 1.0, yolo11: 0.85, yolo12: 0.85, yolov10: 0.75, yolo_world: 0.9 },
    overlays: { seg: false, pose: false, obb: false, cls: false },
  });

  const loadGallery = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (categoryFilter !== "all") qs.set("category", categoryFilter);
      const [gRes, fRes] = await Promise.all([
        fetch(`/api/universal/gallery?${qs.toString()}`, { cache: "no-store" }),
        fetch(`/api/universal/gallery/indexed-files`, { cache: "no-store" }),
      ]);
      if (gRes.ok) {
        const d = (await gRes.json()) as { entities: GalleryEntity[]; face_engine?: string; vector_index?: string };
        setEntities(d.entities || []);
        setEngineMeta({ face_engine: d.face_engine, vector_index: d.vector_index });
      }
      if (fRes.ok) {
        const fd = (await fRes.json()) as { files: IndexedFileItem[] };
        setIndexedFiles(fd.files || []);
      }
    } catch {
      /* non-fatal */
    }
  }, [categoryFilter, search]);

  const loadCategories = useCallback(async () => {
    const res = await fetch("/api/universal/categories", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setCatData((await res.json()) as CategoriesPayload);
  }, []);

  const loadLogs = useCallback(async () => {
    const qs = new URLSearchParams();
    if (logSearch.trim()) qs.set("search", logSearch.trim());
    if (logCat !== "all") qs.set("category", logCat);
    const [res, rRes, aRes] = await Promise.all([
      fetch(`/api/universal/gallery/logs?${qs.toString()}`, { cache: "no-store" }).catch(() => null),
      fetch(`/api/universal/reid/timeline?limit=25`, { cache: "no-store" }).catch(() => null),
      fetch(`/api/universal/active-learning?status=PENDING&limit=20`, { cache: "no-store" }).catch(() => null),
    ]);
    if (res?.ok) {
      const d = (await res.json()) as { logs: LogEntry[] };
      setLogs(d.logs || []);
    }
    if (rRes?.ok) {
      const rd = (await rRes.json()) as { timeline?: typeof reidHops };
      setReidHops(rd.timeline || []);
    }
    if (aRes?.ok) {
      const ad = (await aRes.json()) as { items?: typeof alQueue };
      setAlQueue(ad.items || []);
    }
  }, [logCat, logSearch]);

  const loadSettings = useCallback(async () => {
    const [res, eRes] = await Promise.all([
      fetch("/api/universal/settings/vision", { cache: "no-store" }).catch(() => null),
      fetch("/api/universal/ensemble/status", { cache: "no-store" }).catch(() => null),
    ]);
    if (res?.ok) setVSettings((await res.json()) as VisionSettingsState);
    if (eRes?.ok) setEnsemble((await eRes.json()) as EnsembleState);
  }, []);

  const updateEnsemble = async (patch: Partial<EnsembleState>) => {
    const next = {
      ...ensemble,
      ...patch,
      weights: patch.weights ? { ...ensemble.weights, ...patch.weights } : ensemble.weights,
      overlays: patch.overlays ? { ...ensemble.overlays, ...patch.overlays } : ensemble.overlays,
    };
    setEnsemble(next);
    const res = await fetch("/api/universal/ensemble/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) setNotice("Multi-YOLO Ensemble configuration updated live.");
  };

  const closeEditModal = useCallback(() => {
    setPendingPoseFiles((prev) => {
      prev.forEach((p) => {
        try {
          URL.revokeObjectURL(p.previewUrl);
        } catch {
          /* ignore */
        }
      });
      return [];
    });
    setEditModalError(null);
    setEditingEntity(null);
  }, []);

  useEffect(() => {
    if (!editingEntity) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeEditModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeEditModal, editingEntity]);

  const handleSelectPoseFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setEditModalError(null);
    const additions = Array.from(files).slice(0, 12).map((f) => ({
      name: f.name,
      file: f,
      previewUrl: URL.createObjectURL(f),
    }));
    setPendingPoseFiles((prev) => [...prev, ...additions].slice(0, 12));
  };

  const saveEntityEdit = async (extraFile?: File | null) => {
    if (!editingEntity) return;
    setBusy(true);
    setError(null);
    setEditModalError(null);
    try {
      const filesToUpload: File[] = pendingPoseFiles.map((p) => p.file);
      if (extraFile) filesToUpload.push(extraFile);

      const payload: Record<string, unknown> = {
        full_name: editName.trim() || editingEntity.full_name,
        category: editingEntity.category,
        role_or_subcategory: editRole,
        department_or_branch: editDept,
        status: editStatus,
      };
      if (filesToUpload.length === 1) {
        payload.image_base64 = await fileToBase64(filesToUpload[0]!);
        payload.image_filename = filesToUpload[0]!.name;
        payload.pose = "extra_angle";
      } else if (filesToUpload.length > 1) {
        const batch: Array<{ image_base64: string; image_filename: string; pose: string }> = [];
        for (let i = 0; i < filesToUpload.length; i += 1) {
          const f = filesToUpload[i]!;
          batch.push({
            image_base64: await fileToBase64(f),
            image_filename: f.name,
            pose: `pose_${i + 1}`,
          });
        }
        payload.images_base64 = batch;
      }

      const res = await fetch(`/api/universal/gallery/${encodeURIComponent(editingEntity.entity_id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; detail?: string; uploaded_count?: number };
      if (!res.ok) {
        const msg = body.error || body.detail || `Failed to update profile (HTTP ${res.status}).`;
        setEditModalError(msg);
        throw new Error(msg);
      }
      const added = filesToUpload.length;
      const targetId = editingEntity.entity_id;
      const targetName = editName.trim() || editingEntity.full_name;
      setBrokenImgIds((prev) => {
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      setNotice(
        `Updated "${targetName}" (${targetId})${added > 0 ? ` — added ${added} new pose photo(s) & re-indexed!` : "."}`,
      );
      closeEditModal();
      await loadGallery();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Update failed.";
      setEditModalError(msg);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      void loadGallery();
      void loadCategories();
      void loadLogs();
      void loadSettings();
    }, 0);
    return () => clearTimeout(t);
  }, [loadCategories, loadGallery, loadLogs, loadSettings]);

  const handleSmartUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (!canManage) {
      setError("Sign in as Admin or Organizer to upload and auto-enroll files.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const batchResults: Array<{ filename: string; status: string; file_type: string; summary: string; magic_ok?: boolean }> = [];

    for (const file of Array.from(fileList)) {
      try {
        const b64 = await fileToBase64(file);
        const res = await fetch("/api/universal/omni/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename: file.name,
            content_base64: b64,
            label: newEntityId.trim(),
            display_name: newEntityName.trim(),
            category: uploadCategory,
            auto_enroll: autoEnrollOnUpload,
            async_mode: false,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          status?: string;
          file_type?: string;
          summary?: string;
          error?: string;
          magic?: { verified?: boolean };
        };
        if (!res.ok) {
          batchResults.push({ filename: file.name, status: "Failed", file_type: "error", summary: data.error || "Upload failed", magic_ok: false });
        } else {
          batchResults.push({
            filename: file.name,
            status: data.status || "Processed",
            file_type: data.file_type || "file",
            summary: data.summary || "Done",
            magic_ok: data.magic?.verified !== false,
          });
        }
      } catch (err) {
        batchResults.push({
          filename: file.name,
          status: "Failed",
          file_type: "error",
          summary: err instanceof Error ? err.message : "Failed",
        });
      }
    }

    setUploadResults(batchResults);
    setNotice(`Processed ${batchResults.length} file(s) via Universal Sandboxed Ingestion Engine.`);
    setBusy(false);
    await loadGallery();
  };

  const handleInspect4K = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const b64 = await fileToBase64(file);
      const res = await fetch("/api/universal/gallery/detect-crops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_base64: b64,
          camera_name: file.name,
          auto_enhance: vSettings.auto_enhance_low_quality,
          enable_tiling: vSettings.enable_4k_tiling,
          conf: vSettings.conf_threshold,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "4K inspection failed.");
      setInspectorData(data);
      const drafts: Record<number, { name: string; id: string; category: string; role: string }> = {};
      for (const d of (data.detections || []) as CropDetection[]) {
        drafts[d.index] = {
          name: d.entity_id !== "UNKNOWN" ? d.name : "",
          id: d.entity_id !== "UNKNOWN" ? d.entity_id : "",
          category: d.category_key === "unknown" ? "person" : d.category_key,
          role: d.role_or_subcategory || "Student",
        };
      }
      setCropDrafts(drafts);
      setNotice(`Detected ${data.total_detected} object(s)/face(s) · Quality: ${data.quality.quality_badge} · Tiles scanned: ${data.tiles_scanned}`);
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Inspection failed.");
    } finally {
      setBusy(false);
    }
  };

  const enrollCrop = async (det: CropDetection) => {
    const draft = cropDrafts[det.index];
    if (!draft?.name.trim()) {
      setError("Enter a Name before enrolling this crop.");
      return;
    }
    setError(null);
    try {
      const res = await fetch("/api/universal/gallery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity_id: draft.id.trim() || draft.name.trim(),
          full_name: draft.name.trim(),
          category: draft.category,
          role_or_subcategory: draft.role,
          image_base64: det.crop_base64,
          image_filename: `crop_${det.index}.jpg`,
          pose: "cropped",
        }),
      });
      if (!res.ok) throw new Error("Failed to enroll crop.");
      setNotice(`Enrolled "${draft.name}" (${draft.category}) into the Universal Gallery!`);
      await loadGallery();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enroll failed.");
    }
  };

  const deleteEntity = async (eid: string, name: string) => {
    setError(null);
    const res = await fetch(`/api/universal/gallery/${encodeURIComponent(eid)}`, { method: "DELETE" });
    if (res.ok) {
      setNotice(`Removed "${name}" (${eid}) from gallery.`);
      await loadGallery();
    }
  };

  const addVocabPrompt = async () => {
    if (!vocabInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/universal/vocabulary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ add_class: vocabInput.trim() }),
      });
      if (!res.ok) throw new Error("Could not update vocabulary.");
      const d = (await res.json()) as { count: number };
      setVocabInput("");
      setNotice(`Live open-vocabulary updated — ${d.count} classes active right now!`);
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  };

  const saveVisionSettings = async (patch: Partial<VisionSettingsState>) => {
    const merged = { ...vSettings, ...patch };
    setVSettings(merged);
    const res = await fetch("/api/universal/settings/vision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) setNotice("Vision quality & threshold settings saved live.");
  };

  const discoverLocal = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/universal/cameras/discover-local", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { cameras: Array<{ index: number; width: number; height: number; label: string }> };
        setLocalCams(d.cameras || []);
        setNotice(`Discovered ${(d.cameras || []).length} local camera index(es) on Python bridge.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const mobileUrl = typeof window !== "undefined" ? `${window.location.origin}/stream/mobile` : "/stream/mobile";

  return (
    <div className="space-y-5">
      <Panel
        title="Universal Multi-Category Identity Gallery, All-Format Ingestion & 4K Quality Hub"
        subtitle="Humans, Animals, Retail Products, Electronics/Hardware Plugins, Vehicles & Tools · 4K/3K SAHI Tiling · Low-Light Restoration · Zero-App Mobile Streamer."
        icon={<Database className="h-4 w-4 text-cyan-500" />}
        actions={
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setSubTab("gallery")} className={subTab === "gallery" ? buttonPrimary : buttonGhost}>
              <UserCheck className="h-3.5 w-3.5" /> Gallery &amp; Upload ({entities.length})
            </button>
            <button type="button" onClick={() => setSubTab("inspector")} className={subTab === "inspector" ? buttonPrimary : buttonGhost}>
              <ScanSearch className="h-3.5 w-3.5" /> 4K / Low-Quality Crop
            </button>
            <button type="button" onClick={() => setSubTab("vocab")} className={subTab === "vocab" ? buttonPrimary : buttonGhost}>
              <Layers className="h-3.5 w-3.5" /> Global Vocabulary
            </button>
            <button type="button" onClick={() => setSubTab("logs")} className={subTab === "logs" ? buttonPrimary : buttonGhost}>
              <Database className="h-3.5 w-3.5" /> Logs &amp; Export
            </button>
            <button type="button" onClick={() => setSubTab("settings")} className={subTab === "settings" ? buttonPrimary : buttonGhost}>
              <Sliders className="h-3.5 w-3.5" /> Mobile &amp; Quality
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <MetricTile label="Enrolled Profiles" value={entities.length} hint="People · Animals · SKUs · Tech" tone="emerald" />
          <MetricTile label="Active Open-Vocab Classes" value={catData?.active_classes?.length ?? 25} hint="Zero-shot open vocabulary" tone="cyan" />
          <MetricTile label="Indexed Files (40+ exts)" value={indexedFiles.length} hint="Sandboxed, never executes code" tone="amber" />
          <MetricTile
            label="Recognition Engine"
            value={vSettings.auto_enhance_low_quality ? "4K + Enhance ON" : "4K Direct"}
            hint={engineMeta.face_engine || "ArcFace / 192-D Descriptor"}
            tone="cyan"
          />
        </div>
      </Panel>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      {/* SUB-TAB 1: UNIVERSAL GALLERY & ALL-FORMAT SMART UPLOAD */}
      {subTab === "gallery" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <Panel
            className="xl:col-span-5"
            title="Omni-Format Smart Upload & Auto-Enroll (80+ File Formats)"
            subtitle="Magic-byte verified · Images/RAW/DICOM, Videos/DAV, Audio (Faster-Whisper), Scanned PDF OCR/CV, XLSX/SQLite/VCF/ICS, EML, 7Z/ZIP/TAR, CAD/3D/GeoJSON."
            icon={<FileArchive className="h-4 w-4 text-emerald-500" />}
          >
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <Field label="Default Category">
                  <select value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value)} className={inputClass}>
                    <option value="person">Person / Identity</option>
                    <option value="animal">Animal / Wildlife</option>
                    <option value="product">Commercial Product / SKU</option>
                    <option value="hardware_tech">Hardware / Tech Plugin</option>
                    <option value="vehicle">Vehicle</option>
                    <option value="tool">Tool / Safety Gear</option>
                    <option value="custom">Custom</option>
                  </select>
                </Field>
                <Field label="Default Role / Subcategory">
                  <input value={newEntityRole} onChange={(e) => setNewEntityRole(e.target.value)} placeholder="Student / SKU / Species" className={inputClass} />
                </Field>
                <Field label="Optional ID / SKU">
                  <input value={newEntityId} onChange={(e) => setNewEntityId(e.target.value)} placeholder="e.g. 79209 or SKU-101" className={inputClass} />
                </Field>
                <Field label="Optional Display Name">
                  <input value={newEntityName} onChange={(e) => setNewEntityName(e.target.value)} placeholder="e.g. Muhammad Abdullah Ali" className={inputClass} />
                </Field>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoEnrollOnUpload}
                  onChange={(e) => setAutoEnrollOnUpload(e.target.checked)}
                  className="accent-emerald-500"
                />
                Auto-enroll ZIP <code>{"<ID>_<Name>/"}</code> datasets, images &amp; CSV/XLSX rows directly into gallery
              </label>

              <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-cyan-500/40 bg-cyan-500/5 p-6 text-center hover:bg-cyan-500/10 transition">
                {busy ? <Loader2 className="h-7 w-7 animate-spin text-cyan-500" /> : <Upload className="h-7 w-7 text-cyan-500" />}
                <span className="text-xs font-bold">Drop or Click to Upload ANY File(s) or Dataset ZIPs</span>
                <span className="text-[10.5px] text-secondary-token">
                  80+ formats · Magic-Byte Guard · PDF OCR/CV Auto-Parser · Local Audio · .eml .vcf .ics .geojson .sqlite .7z .zip .tar .dng .dcm
                </span>
                <input
                  type="file"
                  multiple
                  disabled={busy || !canManage}
                  onChange={(e) => void handleSmartUploadFiles(e.target.files)}
                  className="hidden"
                />
              </label>

              {uploadResults.length > 0 && (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {uploadResults.map((r, i) => (
                    <div key={`${r.filename}-${i}`} className="flex items-center justify-between gap-2 rounded-lg border border-token surface-elevated px-2.5 py-1.5 text-[11px]">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{r.filename}</p>
                        <p className="text-[10px] text-secondary-token truncate">{r.summary}</p>
                      </div>
                      <Chip tone={r.status === "Failed" ? "red" : r.status === "Enrolled" ? "emerald" : "cyan"}>
                        {r.status}
                      </Chip>
                    </div>
                  ))}
                </div>
              )}

              {indexedFiles.length > 0 && (
                <div className="pt-2 border-t border-token space-y-1">
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted-token">Indexed File Library ({indexedFiles.length})</p>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {indexedFiles.slice(0, 10).map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-2 text-[10.5px] text-secondary-token">
                        <span className="truncate font-mono">{f.filename}</span>
                        <Chip tone={f.status === "Failed" ? "red" : f.status === "Enrolled" ? "emerald" : "neutral"}>{f.status}</Chip>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Panel>

          <Panel
            className="xl:col-span-7"
            title={`Universal Profile & Reference Gallery (${entities.length})`}
            subtitle="Registered identities, animals, SKUs, and hardware items with multi-angle reference thumbnails."
            icon={<UserCheck className="h-4 w-4 text-cyan-500" />}
            actions={
              <div className="flex flex-wrap gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-token" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, ID, role..."
                    className={`${inputClass} pl-7 text-xs w-44`}
                  />
                </div>
                <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="rounded-lg border border-token bg-transparent px-2 py-1 text-xs font-semibold">
                  <option value="all">All Categories</option>
                  <option value="person">Person</option>
                  <option value="animal">Animal</option>
                  <option value="product">Product</option>
                  <option value="hardware_tech">Hardware / Tech</option>
                  <option value="vehicle">Vehicle</option>
                  <option value="tool">Tool</option>
                </select>
                <button type="button" onClick={() => void loadGallery()} className={buttonGhost}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            }
          >
            {entities.length === 0 ? (
              <EmptyState title="No enrolled profiles yet" hint="Upload a <ID>_<Full_Name>.zip or single image on the left." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {entities.map((ent) => (
                  <div key={ent.entity_id} className="surface-elevated rounded-xl overflow-hidden flex flex-col">
                    <div className="relative aspect-square bg-slate-950 flex items-center justify-center overflow-hidden">
                      {ent.ref_url && !brokenImgIds[ent.entity_id] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={ent.ref_url}
                          alt={ent.full_name}
                          className="h-full w-full object-cover"
                          onError={() => {
                            console.error("[Gallery Image Error] Failed to load photo:", ent.entity_id, ent.ref_url);
                            setBrokenImgIds((prev) => ({ ...prev, [ent.entity_id]: true }));
                          }}
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 text-slate-500">
                          <Camera className="h-8 w-8" />
                          <span className="text-[10px]">
                            {brokenImgIds[ent.entity_id] ? "Image load failed" : "No photo uploaded"}
                          </span>
                        </div>
                      )}
                      <div className="absolute right-2 top-2">
                        <Chip tone={ent.pose_count === 0 ? "amber" : ent.category === "person" ? "cyan" : ent.category === "animal" ? "emerald" : "amber"}>
                          {ent.pose_count} poses
                        </Chip>
                      </div>
                    </div>
                    <div className="p-3 space-y-1 flex-1 flex flex-col justify-between">
                      <div>
                        <p className="text-xs font-bold truncate">{ent.full_name}</p>
                        <p className="font-mono text-[10px] text-cyan-500">ID: {ent.entity_id}</p>
                        <p className="text-[10.5px] text-secondary-token truncate">
                          {ent.category} · {ent.role_or_subcategory || "General"}
                        </p>
                      </div>
                      {canManage && (
                        <div className="mt-2 flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditModalError(null);
                              setPendingPoseFiles([]);
                              setEditingEntity(ent);
                              setEditName(ent.full_name || "");
                              setEditRole(ent.role_or_subcategory || "");
                              setEditDept(ent.department_or_branch || "");
                              setEditStatus(ent.status || "active");
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-500/35 py-1 text-[10px] font-semibold text-cyan-400 hover:bg-cyan-500/10 cursor-pointer"
                          >
                            Edit / +Pose
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteEntity(ent.entity_id, ent.full_name)}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-500/30 px-2 py-1 text-[10px] font-semibold text-red-400 hover:bg-red-500/10"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {editingEntity && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget) closeEditModal();
                }}
              >
                <div className="w-full max-w-lg rounded-2xl border border-cyan-500/45 bg-surface-solid p-5 shadow-2xl space-y-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-primary-token">
                        Edit Profile &amp; Upload Pose Photos
                      </h3>
                      <p className="font-mono text-[10.5px] text-cyan-500">
                        ID: {editingEntity.entity_id} · Current: {editingEntity.pose_count} pose(s)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={closeEditModal}
                      className="rounded-lg border border-token px-2 py-1 text-[11px] font-semibold text-muted-token hover:text-primary-token"
                    >
                      Close
                    </button>
                  </div>

                  {editModalError && <Banner tone="error" onDismiss={() => setEditModalError(null)}>{editModalError}</Banner>}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Field label="Full Name">
                      <input value={editName} onChange={(e) => setEditName(e.target.value)} className={inputClass} />
                    </Field>
                    <Field label="Role / Subcategory">
                      <input value={editRole} onChange={(e) => setEditRole(e.target.value)} className={inputClass} />
                    </Field>
                    <Field label="Department / Branch">
                      <input value={editDept} onChange={(e) => setEditDept(e.target.value)} className={inputClass} />
                    </Field>
                    <Field label="Status">
                      <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className={inputClass}>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </Field>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-token">
                    <p className="text-[11px] font-bold text-primary-token">
                      Add New Pose Photos (select 1 or multiple JPG/PNG/WEBP)
                    </p>
                    <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-cyan-500/40 bg-cyan-500/5 p-4 text-center hover:bg-cyan-500/10">
                      <Upload className="h-5 w-5 text-cyan-500" />
                      <span className="text-[11px] font-semibold text-primary-token">Click to choose pose photo(s)</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          handleSelectPoseFiles(e.target.files);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {pendingPoseFiles.length > 0 && (
                      <div className="grid grid-cols-4 gap-2 pt-1 max-h-40 overflow-y-auto">
                        {pendingPoseFiles.map((p, idx) => (
                          <div key={`${p.name}-${idx}`} className="relative overflow-hidden rounded-lg border border-token bg-black">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.previewUrl} alt={p.name} className="h-16 w-full object-cover" />
                            <span className="block truncate px-1 py-0.5 text-[9px] text-slate-200">{p.name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-token">
                    <button type="button" onClick={closeEditModal} className={buttonGhost}>
                      Cancel
                    </button>
                    <button type="button" disabled={busy} onClick={() => void saveEntityEdit(null)} className={buttonPrimary}>
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      {pendingPoseFiles.length > 0 ? `Save & Upload ${pendingPoseFiles.length} Pose(s)` : "Save Changes"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* SUB-TAB 2: 4K / LOW-QUALITY INSPECTOR & AUTO-CROP ENROLL */}
      {subTab === "inspector" && (
        <Panel
          title="4K / 3K SAHI Tiling Inspector & Auto-Crop Quick Enrollment"
          subtitle="Upload any 4K group photo or dark/blurry image — auto-restores quality, detects tiny faces & objects, and lets you name/enroll each crop in 1 click."
          icon={<ScanSearch className="h-4 w-4 text-cyan-500" />}
          actions={
            <label className={buttonPrimary}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Analyze 4K / Group Photo
              <input
                type="file"
                accept="image/*"
                disabled={busy}
                onChange={(e) => void handleInspect4K(e.target.files?.[0] ?? null)}
                className="hidden"
              />
            </label>
          }
        >
          {!inspectorData ? (
            <EmptyState title="Upload any photo or 4K group shot" hint="Runs adaptive CLAHE/gamma/deblur + SAHI tiling + face/object cropping." />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Chip tone="cyan">{inspectorData.quality.quality_badge}</Chip>
                <Chip tone="emerald">{inspectorData.quality.width}×{inspectorData.quality.height}</Chip>
                {inspectorData.weather?.condition && (
                  <Chip tone={inspectorData.weather.condition === "Clear" ? "emerald" : "amber"}>
                    Weather: {inspectorData.weather.condition}
                  </Chip>
                )}
                <Chip tone="neutral">Tiles: {inspectorData.tiles_scanned}</Chip>
                {inspectorData.zone_meta?.stage2_verified !== undefined && inspectorData.zone_meta.stage2_verified > 0 && (
                  <Chip tone="cyan">Stage-2 Verified: {inspectorData.zone_meta.stage2_verified}</Chip>
                )}
                <Chip tone="amber">Detected: {inspectorData.detections.length}</Chip>
                {inspectorData.enhancements_applied.length > 0 && (
                  <Chip tone="emerald">Applied: {inspectorData.enhancements_applied.join(", ")}</Chip>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border border-token bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={inspectorData.annotated_base64} alt="4K annotated output" className="w-full max-h-[540px] object-contain" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {inspectorData.detections.map((d) => {
                  const dr = cropDrafts[d.index] ?? { name: "", id: "", category: "person", role: "Student" };
                  return (
                    <div key={d.index} className="surface-elevated rounded-xl p-3 flex gap-3">
                      <div className="h-24 w-24 shrink-0 overflow-hidden rounded-lg bg-black border border-token">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={d.crop_base64} alt={d.name} className="h-full w-full object-cover" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold truncate">{d.name}</span>
                          <Chip tone={d.ambiguous ? "amber" : d.status === "Identified" ? "emerald" : "cyan"}>
                            {d.ambiguous ? "Verifying" : `${Math.round(d.confidence * 100)}%`}
                          </Chip>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <Chip
                            tone={
                              d.ambiguous
                                ? "amber"
                                : d.visibility_tag === "Long-Range Upscaled"
                                ? "cyan"
                                : d.visibility_tag === "Partial/Occluded"
                                ? "amber"
                                : "emerald"
                            }
                          >
                            {d.visibility_badge || `${Math.round(d.confidence * 100)}% • ${d.upscaled ? "Long-Range Upscaled" : "Clear"}`}
                          </Chip>
                          {d.ambiguous && <span className="text-[10px] font-semibold text-amber-400">Unknown / Verifying...</span>}
                        </div>
                        <input
                          value={dr.name}
                          onChange={(e) => setCropDrafts((prev) => ({ ...prev, [d.index]: { ...dr, name: e.target.value } }))}
                          placeholder="Assign Name..."
                          className={`${inputClass} py-1 text-[11px]`}
                        />
                        <div className="grid grid-cols-2 gap-1">
                          <input
                            value={dr.id}
                            onChange={(e) => setCropDrafts((prev) => ({ ...prev, [d.index]: { ...dr, id: e.target.value } }))}
                            placeholder="ID / SKU"
                            className={`${inputClass} py-1 text-[11px]`}
                          />
                          <select
                            value={dr.category}
                            onChange={(e) => setCropDrafts((prev) => ({ ...prev, [d.index]: { ...dr, category: e.target.value } }))}
                            className={`${inputClass} py-1 text-[11px]`}
                          >
                            <option value="person">Person</option>
                            <option value="animal">Animal</option>
                            <option value="product">Product</option>
                            <option value="hardware_tech">Tech</option>
                          </select>
                        </div>
                        {canManage && (
                          <button type="button" onClick={() => void enrollCrop(d)} className={`${buttonPrimary} w-full py-1 text-[10px]`}>
                            <CheckCircle2 className="h-3 w-3" /> Save to Gallery
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Panel>
      )}

      {/* SUB-TAB 3: GLOBAL VOCABULARY & CATEGORIES */}
      {subTab === "vocab" && (
        <Panel
          title="Dynamic Custom Vocabulary Bar & Global Category Configuration (categories.json)"
          subtitle="Type any new object, animal, product, or hardware plugin — the AI begins detecting it immediately without retraining."
          icon={<Sparkles className="h-4 w-4 text-emerald-500" />}
        >
          <div className="flex flex-wrap gap-2 mb-4">
            <input
              value={vocabInput}
              onChange={(e) => setVocabInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void addVocabPrompt();
                }
              }}
              placeholder='Type comma-separated classes: e.g. "solar panel, raspberry pi 5, pepsi bottle, german shepherd"'
              className={`${inputClass} flex-1 min-w-[260px]`}
            />
            <button type="button" disabled={busy || !canManage} onClick={() => void addVocabPrompt()} className={buttonPrimary}>
              <Plus className="h-3.5 w-3.5" /> Add to Live Detection
            </button>
          </div>

          {catData && (
            <div className="space-y-4">
              {Object.entries(catData.categories).map(([key, cat]) => (
                <div key={key} className="surface-elevated rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold">{cat.label}</h3>
                    <Chip tone="cyan">{cat.color_key.toUpperCase()}</Chip>
                  </div>
                  {Object.entries(cat.groups).map(([gname, items]) => (
                    <div key={gname} className="space-y-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-token">{gname.replace(/_/g, " ")}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {items.map((item) => {
                          const isActive = catData.active_classes.includes(item.toLowerCase());
                          return (
                            <button
                              key={item}
                              type="button"
                              disabled={!canManage}
                              onClick={() => {
                                setVocabInput(item);
                              }}
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                                isActive
                                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-400"
                                  : "border-token text-secondary-token hover:border-cyan-500/40"
                              }`}
                            >
                              {item}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* SUB-TAB 4: DETECTION LOGS & EXPORT */}
      {subTab === "logs" && (
        <Panel
          title="Cross-Camera Deduplicated Activity Feed & Exports"
          subtitle="Filter by category, camera, name, or ID — export logs.csv, detections.csv, and detections.json in one click."
          icon={<Database className="h-4 w-4 text-cyan-500" />}
          actions={
            <div className="flex flex-wrap gap-1.5">
              {(["logs_csv", "detections_csv", "detections_json"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await fetch(`/api/universal/gallery/export/${fmt}`);
                      if (!res.ok) throw new Error("Export failed.");
                      const blob = await res.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = fmt === "detections_json" ? "detections.json" : fmt === "detections_csv" ? "detections.csv" : "logs.csv";
                      a.click();
                      URL.revokeObjectURL(url);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Export failed.");
                    }
                  }}
                  className={fmt === "detections_json" ? buttonPrimary : buttonGhost}
                >
                  <Download className="h-3.5 w-3.5" /> {fmt === "detections_json" ? "detections.json" : fmt === "detections_csv" ? "detections.csv" : "logs.csv"}
                </button>
              ))}
            </div>
          }
        >
          <div className="mb-3 flex flex-wrap gap-2">
            <input value={logSearch} onChange={(e) => setLogSearch(e.target.value)} placeholder="Filter name or ID..." className={`${inputClass} w-52 text-xs`} />
            <select value={logCat} onChange={(e) => setLogCat(e.target.value)} className="rounded-lg border border-token bg-transparent px-2 py-1 text-xs font-semibold">
              <option value="all">All Categories</option>
              <option value="person">Person</option>
              <option value="animal">Animal</option>
              <option value="product">Product</option>
              <option value="hardware_tech">Hardware / Tech</option>
              <option value="vehicle">Vehicle</option>
            </select>
            <button type="button" onClick={() => void loadLogs()} className={buttonGhost}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>

          {logs.length > 0 && (() => {
            const counts: Record<string, number> = {};
            for (const l of logs) counts[l.category] = (counts[l.category] || 0) + 1;
            const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
            const maxVal = Math.max(1, ...entries.map((e) => e[1]));
            const catHex: Record<string, string> = { person: "#3b82f6", animal: "#10b981", product: "#f59e0b", hardware_tech: "#a855f7", vehicle: "#06b6d4" };
            return (
              <div className="mb-4 surface-elevated rounded-xl p-3.5 space-y-2">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted-token">Category Distribution ({logs.length} events)</p>
                <div className="space-y-1.5">
                  {entries.map(([cat, count]) => (
                    <div key={cat} className="flex items-center gap-3 text-xs">
                      <span className="w-28 font-semibold capitalize truncate">{cat.replace("_", " ")}</span>
                      <div className="flex-1 h-2.5 rounded-full bg-slate-800/70 overflow-hidden">
                        <div className="h-full rounded-full transition-all" style={{ width: `${(count / maxVal) * 100}%`, backgroundColor: catHex[cat] || "#06b6d4" }} />
                      </div>
                      <span className="tabular-nums-mono w-10 text-right font-bold">{count}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {logs.length === 0 ? (
            <EmptyState title="No detection logs yet" hint="Run a 4K group photo inspection or start a mobile/RTSP camera stream." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Ref</th>
                    <th className="py-2 pr-3">Name / ID</th>
                    <th className="py-2 pr-3">Category / Role</th>
                    <th className="py-2 pr-3">Camera</th>
                    <th className="py-2 pr-3">Conf</th>
                    <th className="py-2">Quality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3 font-mono text-[10.5px]">{new Date(l.timestamp).toLocaleString()}</td>
                      <td className="py-2 pr-3">
                        {l.ref_image_path ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={l.ref_image_path} alt={l.name} className="h-8 w-8 rounded object-cover border border-token" />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <p className="font-bold">{l.name}</p>
                        <p className="font-mono text-[10px] text-cyan-500">{l.entity_id}</p>
                      </td>
                      <td className="py-2 pr-3 text-secondary-token">{l.category} · {l.role_or_subcategory}</td>
                      <td className="py-2 pr-3">{l.camera_name}</td>
                      <td className="py-2 pr-3 font-mono font-bold">{Math.round(l.confidence * 100)}%</td>
                      <td className="py-2"><Chip tone="cyan">{l.quality_badge}</Chip></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-4 pt-3 border-t border-token grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="surface-elevated rounded-xl p-3 space-y-2">
                  <p className="font-bold">Cross-Camera Re-ID Movement Timeline ({reidHops.length})</p>
                  {reidHops.length === 0 ? (
                    <p className="text-[11px] text-muted-token">No cross-camera identity hops recorded yet.</p>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {reidHops.slice(0, 12).map((h) => (
                        <div key={h.id} className="flex items-center justify-between gap-2 text-[10.5px] border-b border-token/50 py-1">
                          <span className="font-semibold truncate">{h.full_name} → {h.camera_name}</span>
                          <span className="font-mono text-cyan-400 shrink-0">{Math.round(h.dwell_sec)}s</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="surface-elevated rounded-xl p-3 space-y-2">
                  <p className="font-bold">Active Learning Uncertainty Queue (0.25–0.45 Conf · {alQueue.length})</p>
                  {alQueue.length === 0 ? (
                    <p className="text-[11px] text-muted-token">No uncertain detections awaiting Admin verification.</p>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {alQueue.slice(0, 10).map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2 text-[10.5px] border-b border-token/50 py-1">
                          <span className="truncate">{item.predicted_label} ({Math.round(item.confidence * 100)}%) · {item.camera_name}</span>
                          {canManage && (
                            <div className="flex gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={async () => {
                                  await fetch(`/api/universal/active-learning/${item.id}/resolve`, {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ action: "verify" }),
                                  });
                                  await loadLogs();
                                }}
                                className="text-emerald-400 font-bold hover:underline"
                              >
                                Verify
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await fetch(`/api/universal/active-learning/${item.id}/resolve`, {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ action: "dismiss" }),
                                  });
                                  await loadLogs();
                                }}
                                className="text-red-400 font-bold hover:underline"
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </Panel>
      )}

      {/* SUB-TAB 5: ZERO-APP MOBILE STREAMER & QUALITY SETTINGS */}
      {subTab === "settings" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Panel
            title="Zero-App Mobile Phone Streamer (/stream/mobile)"
            subtitle="Open this link on any phone on the same Wi-Fi to stream live directly into the Multi-Cam Grid — zero app install."
            icon={<Smartphone className="h-4 w-4 text-emerald-500" />}
          >
            <div className="space-y-3 text-xs">
              <p className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 font-mono text-emerald-400 break-all">
                {mobileUrl}
              </p>
              <Link href="/stream/mobile" className={buttonPrimary}>
                <Smartphone className="h-3.5 w-3.5" /> Open Mobile Streamer Page
              </Link>
              <div className="pt-3 border-t border-token space-y-2">
                <button type="button" onClick={() => void discoverLocal()} disabled={busy} className={buttonGhost}>
                  <Camera className="h-3.5 w-3.5 text-cyan-500" /> Auto-Detect Local USB/Laptop Cameras (0–4)
                </button>
                {localCams.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {localCams.map((c) => (
                      <Chip key={c.index} tone="emerald">
                        #{c.index} ({c.width}×{c.height})
                      </Chip>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Panel>

          <Panel
            title="4K Tiling, Low-Quality Restoration & Thresholds"
            subtitle="Live accuracy controls applied immediately to the Python Vision Engine."
            icon={<Sliders className="h-4 w-4 text-cyan-500" />}
          >
            <div className="space-y-4 text-xs">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold">Auto-Enhance Low Quality (CLAHE + Gamma + Deblur + Upscale &lt;60px)</span>
                <input
                  type="checkbox"
                  checked={vSettings.auto_enhance_low_quality}
                  onChange={(e) => void saveVisionSettings({ auto_enhance_low_quality: e.target.checked })}
                  className="accent-emerald-500 h-4 w-4"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold">4K / 3K SAHI Overlapping Multi-Scale Tiling</span>
                <input
                  type="checkbox"
                  checked={vSettings.enable_4k_tiling}
                  onChange={(e) => void saveVisionSettings({ enable_4k_tiling: e.target.checked })}
                  className="accent-cyan-500 h-4 w-4"
                />
              </label>
              <label className="block space-y-1">
                <span className="flex justify-between font-semibold">
                  <span>Identity Similarity Threshold (Unknown Cutoff)</span>
                  <span className="font-mono">{Math.round(vSettings.similarity_threshold * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.4}
                  max={0.95}
                  step={0.02}
                  value={vSettings.similarity_threshold}
                  onChange={(e) => void saveVisionSettings({ similarity_threshold: Number(e.target.value) })}
                  className="w-full accent-emerald-500"
                />
              </label>
              <label className="block space-y-1">
                <span className="flex justify-between font-semibold">
                  <span>Detection Confidence Threshold</span>
                  <span className="font-mono">{Math.round(vSettings.conf_threshold * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.15}
                  max={0.85}
                  step={0.05}
                  value={vSettings.conf_threshold}
                  onChange={(e) => void saveVisionSettings({ conf_threshold: Number(e.target.value) })}
                  className="w-full accent-cyan-500"
                />
              </label>
              <label className="block space-y-1">
                <span className="flex justify-between font-semibold">
                  <span>NMS Overlap Threshold</span>
                  <span className="font-mono">{Math.round(vSettings.nms_threshold * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.2}
                  max={0.8}
                  step={0.05}
                  value={vSettings.nms_threshold}
                  onChange={(e) => void saveVisionSettings({ nms_threshold: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </label>
            </div>
          </Panel>
          <Panel
            className="md:col-span-2"
            title="All-Weather Restoration, 3-Zone Multi-Range Precision & Anti-False-Positive Guard"
            subtitle="Configure adaptive DCP dehazing, rain-streak removal, night enhancement, wind-shake stabilizer, TTA, and face ambiguity margin-gap."
            icon={<Sparkles className="h-4 w-4 text-sky-400" />}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <Field label="Detection Precision Mode">
                <select
                  value={vSettings.precision_mode ?? "balanced"}
                  onChange={(e) => void saveVisionSettings({ precision_mode: e.target.value as "balanced" | "ultra_accurate" })}
                  className={inputClass}
                >
                  <option value="balanced">Balanced (Real-Time)</option>
                  <option value="ultra_accurate">Ultra-Accurate (SAHI + TTA + 2-Stage)</option>
                </select>
              </Field>
              <Field label="All-Weather Restoration Mode">
                <select
                  value={vSettings.weather_mode ?? "auto"}
                  onChange={(e) => void saveVisionSettings({ weather_mode: e.target.value as "auto" | "storm_extreme" | "off" })}
                  className={inputClass}
                >
                  <option value="auto">Auto-Weather (Classify &amp; Clear)</option>
                  <option value="storm_extreme">Storm / Extreme (Max Dehaze + Derain)</option>
                  <option value="off">Off (Raw Frame)</option>
                </select>
              </Field>
              <Field label="3-Zone Range Priority">
                <select
                  value={vSettings.range_priority ?? "all_ranges"}
                  onChange={(e) =>
                    void saveVisionSettings({
                      range_priority: e.target.value as "all_ranges" | "close_up" | "mid_range" | "long_range",
                    })
                  }
                  className={inputClass}
                >
                  <option value="all_ranges">All Ranges (Close + Mid + SAHI)</option>
                  <option value="close_up">Close-Up (0.5m–3m)</option>
                  <option value="mid_range">Mid-Range (3m–15m)</option>
                  <option value="long_range">Long-Range SAHI (15m–100m+)</option>
                </select>
              </Field>
              <label className="block space-y-1">
                <span className="flex justify-between font-semibold">
                  <span>Weather Restoration Strength</span>
                  <span className="font-mono">{(vSettings.weather_strength ?? 1.0).toFixed(2)}×</span>
                </span>
                <input
                  type="range"
                  min={0.1}
                  max={2.0}
                  step={0.1}
                  value={vSettings.weather_strength ?? 1.0}
                  onChange={(e) => void saveVisionSettings({ weather_strength: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </label>
              <label className="block space-y-1">
                <span className="flex justify-between font-semibold">
                  <span>Face Ambiguity Margin Gap</span>
                  <span className="font-mono">{(vSettings.margin_gap ?? 0.04).toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={0.0}
                  max={0.15}
                  step={0.01}
                  value={vSettings.margin_gap ?? 0.04}
                  onChange={(e) => void saveVisionSettings({ margin_gap: Number(e.target.value) })}
                  className="w-full accent-amber-400"
                />
              </label>
              <div className="space-y-2 pt-1">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-semibold">Test-Time Augmentation (H-Flip TTA)</span>
                  <input
                    type="checkbox"
                    checked={vSettings.enable_tta ?? false}
                    onChange={(e) => void saveVisionSettings({ enable_tta: e.target.checked })}
                    className="accent-cyan-500 h-4 w-4"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-semibold">Wind-Shake Digital Stabilizer</span>
                  <input
                    type="checkbox"
                    checked={vSettings.enable_stabilizer ?? true}
                    onChange={(e) => void saveVisionSettings({ enable_stabilizer: e.target.checked })}
                    className="accent-emerald-500 h-4 w-4"
                  />
                </label>
              </div>
            </div>
          </Panel>
          <Panel
            className="md:col-span-2"
            title="Multi-YOLO Ensemble Weights (WBF Fusion) & Specialized Task Overlays"
            subtitle="Combine YOLO26 with YOLOv11, YOLOv12, YOLOv10, and YOLO-World using Weighted Boxes Fusion + live Seg/Pose/OBB/Cls heads."
            icon={<Layers className="h-4 w-4 text-purple-400" />}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
              <div className="space-y-3">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-bold">Enable Multi-YOLO Ensemble (WBF Fusion)</span>
                  <input
                    type="checkbox"
                    checked={ensemble.ensemble_enabled}
                    onChange={(e) => void updateEnsemble({ ensemble_enabled: e.target.checked })}
                    className="accent-purple-500 h-4 w-4"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {(["seg", "pose", "obb", "cls"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => void updateEnsemble({ overlays: { ...ensemble.overlays, [k]: !ensemble.overlays[k] } })}
                      className={ensemble.overlays[k] ? buttonPrimary : buttonGhost}
                    >
                      {k.toUpperCase()} Overlay {ensemble.overlays[k] ? "ON" : "OFF"}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-secondary-token">
                  Active primary detector: <strong className="font-mono text-cyan-400">{ensemble.primary_model}</strong>
                </p>
              </div>
              <div className="space-y-2.5">
                {(["yolo26", "yolo11", "yolo12", "yolov10", "yolo_world"] as const).map((fam) => (
                  <label key={fam} className="block space-y-0.5">
                    <span className="flex justify-between font-semibold">
                      <span className="uppercase">{fam.replace("_", "-")} Weight</span>
                      <span className="font-mono">{(ensemble.weights[fam] ?? 0.85).toFixed(2)}</span>
                    </span>
                    <input
                      type="range"
                      min={0.1}
                      max={1.5}
                      step={0.05}
                      value={ensemble.weights[fam] ?? 0.85}
                      onChange={(e) => void updateEnsemble({ weights: { ...ensemble.weights, [fam]: Number(e.target.value) } })}
                      className="w-full accent-purple-500"
                    />
                  </label>
                ))}
              </div>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
