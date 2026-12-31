/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Shared client-side Auto / Manual Detector Mode state (completely decoupled
 * from UI theme storage so Dark/Light theme toggles never reset detector choice).
 */

export type DetectorMode = "auto" | "manual";

export interface DetectorPreset {
  value: string;
  label: string;
  shortLabel: string;
  mode: DetectorMode;
}

export const DETECTOR_PRESETS: DetectorPreset[] = [
  { value: "auto", label: "Auto (Smart Detect)", shortLabel: "Auto", mode: "auto" },
  { value: "yolo26l.pt", label: "YOLO26 Flagship (Large)", shortLabel: "YOLO26 Flagship", mode: "manual" },
  { value: "yolo26n.pt", label: "YOLO26 Fast (Nano CPU)", shortLabel: "YOLO26 Nano", mode: "manual" },
  { value: "ensemble", label: "Multi-YOLO Ensemble (WBF)", shortLabel: "Ensemble WBF", mode: "manual" },
  { value: "yolov8s-worldv2.pt", label: "YOLO-World v2 (Open-Vocab)", shortLabel: "YOLO-World v2", mode: "manual" },
  { value: "yolo26-pose.pt", label: "YOLO26-Pose (Skeleton)", shortLabel: "YOLO26-Pose", mode: "manual" },
  { value: "yoloe-26l-seg.pt", label: "YOLOE-26L Seg (Zero-Shot)", shortLabel: "YOLOE-26L Seg", mode: "manual" },
  { value: "yolo11n.pt", label: "YOLOv11 Fast", shortLabel: "YOLOv11", mode: "manual" },
  { value: "yolo12n.pt", label: "YOLOv12 Fast", shortLabel: "YOLOv12", mode: "manual" },
  { value: "yolov10n.pt", label: "YOLOv10 (NMS-Free)", shortLabel: "YOLOv10", mode: "manual" },
];

export interface DetectorState {
  mode: DetectorMode;
  model: string;
  resolvedModel: string;
  reason?: string;
}

const STORAGE_KEY = "vigil_detector_mode_v1";

export const DEFAULT_DETECTOR_STATE: DetectorState = {
  mode: "auto",
  model: "yolo26l.pt",
  resolvedModel: "yolo26l.pt",
  reason: "Auto Smart Detect active",
};

export function detectorPresetShortLabel(modelKey: string): string {
  const found = DETECTOR_PRESETS.find((p) => p.value === modelKey);
  return found ? found.shortLabel : modelKey.replace(/\.pt$/i, "");
}

export function readStoredDetectorState(): DetectorState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DetectorState>;
    if (parsed.mode !== "auto" && parsed.mode !== "manual") return null;
    const model = typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : "yolo26l.pt";
    const resolvedModel =
      typeof parsed.resolvedModel === "string" && parsed.resolvedModel.trim() ? parsed.resolvedModel.trim() : model;
    return {
      mode: parsed.mode,
      model,
      resolvedModel,
      reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
    };
  } catch {
    return null;
  }
}

export function saveStoredDetectorState(state: DetectorState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage quota issues */
  }
}

export function broadcastDetectorState(state: DetectorState): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DetectorState>("vigil:detector-mode-changed", { detail: state }));
}
