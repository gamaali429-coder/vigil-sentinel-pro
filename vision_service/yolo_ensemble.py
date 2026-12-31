#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Multi-Model YOLO Ensemble Manager & Weighted Boxes Fusion (WBF)
====================================================================================
100% Free & Open-Source (Ultralytics + OpenCV + NumPy).
Supports:
  * Primary Flagship: YOLO26 (yolo26l / yolo26m / yolo26s / yolo26n)
  * Complementary Detectors: YOLOv11, YOLOv12, YOLOv8, YOLOv9, YOLOv10
  * Open-Vocabulary Zero-Shot: YOLO-World v2, YOLOE-26L-Seg
  * Specialized Task Heads: Segmentation (-seg), Pose (-pose), OBB (-obb), Classification (-cls)
  * Weighted Boxes Fusion (WBF) for combining multiple YOLO models into cleaner, higher-accuracy boxes
"""

from __future__ import annotations

import collections
import gc
import threading
from typing import Any


def _sanitize_world_classes(raw_classes: list[Any] | None) -> list[str]:
    import re

    out: list[str] = []
    seen: set[str] = set()
    for item in (raw_classes or []):
        cleaned = re.sub(r"[^a-zA-Z0-9\s\-_/]", "", str(item or "")).strip().lower()
        cleaned = re.sub(r"\s+", " ", cleaned)[:64]
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
        if len(out) >= 200:
            break
    return out


def _validate_bgr_frame(frame: Any) -> Any | None:
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        if frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
            return None
        if frame.ndim == 2:
            frame = cv2.cvtColor(frame, cv2.COLOR_GRAY2BGR)
        elif frame.ndim == 3 and frame.shape[2] == 1:
            frame = cv2.cvtColor(frame, cv2.COLOR_GRAY2BGR)
        elif frame.ndim == 3 and frame.shape[2] == 4:
            frame = cv2.cvtColor(frame, cv2.COLOR_BGRA2BGR)
        elif frame.ndim != 3 or frame.shape[2] != 3:
            return None
        if frame.shape[0] < 4 or frame.shape[1] < 4:
            return None
        if frame.dtype != np.uint8:
            frame = np.clip(frame, 0, 255).astype(np.uint8)
        return np.ascontiguousarray(frame)
    except Exception:
        return None

YOLO_MODEL_CATALOG: dict[str, dict[str, Any]] = {
    "yolo26l.pt": {"family": "yolo26", "label": "YOLO26 Large (Flagship)", "task": "detect", "default_weight": 1.0},
    "yolo26m.pt": {"family": "yolo26", "label": "YOLO26 Medium", "task": "detect", "default_weight": 0.95},
    "yolo26s.pt": {"family": "yolo26", "label": "YOLO26 Small", "task": "detect", "default_weight": 0.90},
    "yolo26n.pt": {"family": "yolo26", "label": "YOLO26 Nano (Fast CPU)", "task": "detect", "default_weight": 0.80},
    "yolo11n.pt": {"family": "yolo11", "label": "YOLOv11 Nano", "task": "detect", "default_weight": 0.85},
    "yolo11s.pt": {"family": "yolo11", "label": "YOLOv11 Small", "task": "detect", "default_weight": 0.90},
    "yolo11m.pt": {"family": "yolo11", "label": "YOLOv11 Medium", "task": "detect", "default_weight": 0.95},
    "yolo11l.pt": {"family": "yolo11", "label": "YOLOv11 Large", "task": "detect", "default_weight": 0.98},
    "yolo12n.pt": {"family": "yolo12", "label": "YOLOv12 Nano", "task": "detect", "default_weight": 0.85},
    "yolo12s.pt": {"family": "yolo12", "label": "YOLOv12 Small", "task": "detect", "default_weight": 0.90},
    "yolo12m.pt": {"family": "yolo12", "label": "YOLOv12 Medium", "task": "detect", "default_weight": 0.95},
    "yolov8n.pt": {"family": "yolov8", "label": "YOLOv8 Nano (Edge)", "task": "detect", "default_weight": 0.75},
    "yolov9t.pt": {"family": "yolov9", "label": "YOLOv9 Tiny", "task": "detect", "default_weight": 0.78},
    "yolov10n.pt": {"family": "yolov10", "label": "YOLOv10 Nano (NMS-Free)", "task": "detect", "default_weight": 0.78},
    "yolov8s-worldv2.pt": {"family": "yolo_world", "label": "YOLO-World v2 Small (Open-Vocab)", "task": "world", "default_weight": 0.90},
    "yolov8l-worldv2.pt": {"family": "yolo_world", "label": "YOLO-World v2 Large (Open-Vocab)", "task": "world", "default_weight": 0.95},
    "yoloe-26l-seg.pt": {"family": "yoloe", "label": "YOLOE-26L Seg (Open-Vocab)", "task": "seg", "default_weight": 0.98},
    "yolo26n-seg.pt": {"family": "seg", "label": "YOLO26-Seg (Masks)", "task": "seg", "default_weight": 0.85},
    "yolo26n-pose.pt": {"family": "pose", "label": "YOLO26-Pose (Skeletons)", "task": "pose", "default_weight": 0.85},
    "yolo26n-obb.pt": {"family": "obb", "label": "YOLO26-OBB (Rotated)", "task": "obb", "default_weight": 0.85},
    "yolo26n-cls.pt": {"family": "cls", "label": "YOLO26-Cls (Scene Class)", "task": "cls", "default_weight": 0.80},
}

COCO_SKELETON: list[tuple[int, int]] = [
    (0, 1), (0, 2), (1, 3), (2, 4),
    (5, 6), (5, 7), (7, 9), (6, 8), (8, 10),
    (5, 11), (6, 12), (11, 12),
    (11, 13), (13, 15), (12, 14), (14, 16),
]


def _box_iou(a: list[float], b: list[float]) -> float:
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    aa = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
    ab = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (aa + ab - inter)


def _family_of(model_name: str) -> str:
    meta = YOLO_MODEL_CATALOG.get(model_name)
    if meta:
        return str(meta["family"])
    low = model_name.lower()
    for fam in ("yolo26", "yolo12", "yolo11", "yolov10", "yolov9", "yolov8", "world", "yoloe"):
        if fam in low:
            return "yolo_world" if fam == "world" else fam
    return "yolo26"


def weighted_boxes_fusion(
    detections_by_model: dict[str, list[dict[str, Any]]],
    weights: dict[str, float] | None = None,
    iou_thr: float = 0.55,
    skip_box_thr: float = 0.15,
) -> list[dict[str, Any]]:
    """
    Pure-Python Weighted Boxes Fusion (WBF) across multiple YOLO models.
    Clusters overlapping same-class detections, averages box coordinates weighted
    by confidence * model_weight, and returns fused boxes with `model_used` attribution.
    """
    if not detections_by_model:
        return []
    wmap = weights or {}
    model_names = list(detections_by_model.keys())
    total_possible_w = sum(max(0.05, float(wmap.get(_family_of(m), wmap.get(m, 1.0)))) for m in model_names) or 1.0

    flat: list[dict[str, Any]] = []
    for mname, items in detections_by_model.items():
        mw = max(0.05, float(wmap.get(_family_of(mname), wmap.get(mname, 1.0))))
        for d in items:
            conf = float(d.get("confidence", 0.0))
            if conf < skip_box_thr:
                continue
            box = [float(v) for v in (d.get("box") or [0, 0, 0, 0])]
            flat.append({
                "label": str(d.get("label", "object")).lower(),
                "confidence": conf,
                "box": box,
                "model": mname,
                "weight": mw,
                "weighted_conf": conf * mw,
            })

    flat.sort(key=lambda x: x["weighted_conf"], reverse=True)
    clusters: list[dict[str, Any]] = []

    for item in flat:
        best_idx = -1
        best_iou = iou_thr
        for idx, cl in enumerate(clusters):
            if cl["label"] != item["label"]:
                continue
            score = _box_iou(item["box"], cl["fused_box"])
            if score >= best_iou:
                best_iou = score
                best_idx = idx
        if best_idx >= 0:
            cl = clusters[best_idx]
            cl["members"].append(item)
            wsum = sum(m["weighted_conf"] for m in cl["members"]) or 1.0
            cl["fused_box"] = [
                round(sum(m["box"][c] * m["weighted_conf"] for m in cl["members"]) / wsum, 1)
                for c in range(4)
            ]
        else:
            clusters.append({
                "label": item["label"],
                "fused_box": [round(v, 1) for v in item["box"]],
                "members": [item],
            })

    fused_out: list[dict[str, Any]] = []
    for cl in clusters:
        members = cl["members"]
        models_hit = list(dict.fromkeys(m["model"].replace(".pt", "") for m in members))
        if len(model_names) > 1 and len(models_hit) > 1:
            fused_conf = sum(m["weighted_conf"] for m in members) / total_possible_w
            model_used = f"{' + '.join(models_hit)} (WBF)"
        else:
            fused_conf = max(m["confidence"] for m in members)
            model_used = models_hit[0]
        fused_out.append({
            "label": cl["label"],
            "confidence": round(min(0.99, fused_conf), 4),
            "box": cl["fused_box"],
            "model_used": model_used,
        })

    fused_out.sort(key=lambda d: d["confidence"], reverse=True)
    return fused_out


class MultiYoloEnsembleManager:
    """Thread-safe lazy multi-model YOLO cache + WBF fusion + task overlays."""

    def __init__(self, primary_engine: Any) -> None:
        self.primary_engine = primary_engine
        self.ensemble_enabled = False
        self.complementary_models: list[str] = ["yolo11n.pt"]
        self.weights: dict[str, float] = {
            "yolo26": 1.0,
            "yolo11": 0.85,
            "yolo12": 0.85,
            "yolov10": 0.75,
            "yolov9": 0.75,
            "yolov8": 0.75,
            "yolo_world": 0.90,
        }
        self.overlays: dict[str, bool] = {
            "seg": False,
            "pose": False,
            "obb": False,
            "cls": False,
        }
        self._cache: dict[str, Any] = {}
        self._lock = threading.Lock()

    def status(self) -> dict[str, Any]:
        return {
            "ok": True,
            "primary_model": self.primary_engine.model_name,
            "ensemble_enabled": self.ensemble_enabled,
            "complementary_models": list(self.complementary_models),
            "weights": dict(self.weights),
            "overlays": dict(self.overlays),
            "loaded_extra_models": list(self._cache.keys()),
            "device": getattr(self.primary_engine, "device", "cpu"),
            "backend": getattr(self.primary_engine, "backend", "CPU"),
            "catalog": YOLO_MODEL_CATALOG,
        }

    def configure(
        self,
        primary_model: str | None = None,
        ensemble_enabled: bool | None = None,
        complementary_models: list[str] | None = None,
        weights: dict[str, float] | None = None,
        overlays: dict[str, bool] | None = None,
    ) -> dict[str, Any]:
        if primary_model and primary_model.strip() in YOLO_MODEL_CATALOG:
            target = primary_model.strip()
            if target != self.primary_engine.model_name:
                threading.Thread(
                    target=self.primary_engine.reload_model,
                    args=(target,),
                    daemon=True,
                    name=f"switch-{target}",
                ).start()
        if ensemble_enabled is not None:
            self.ensemble_enabled = bool(ensemble_enabled)
        if complementary_models is not None:
            self.complementary_models = [m for m in complementary_models if m in YOLO_MODEL_CATALOG][:4]
        if weights is not None:
            for k, v in weights.items():
                self.weights[str(k)] = max(0.05, min(2.0, float(v)))
        if overlays is not None:
            for k in ("seg", "pose", "obb", "cls"):
                if k in overlays:
                    self.overlays[k] = bool(overlays[k])
        return self.status()

    def _get_extra_model(self, model_name: str) -> Any | None:
        with self._lock:
            if model_name in self._cache:
                return self._cache[model_name]
        try:
            from ultralytics import YOLO  # type: ignore

            if "world" in model_name.lower():
                from ultralytics import YOLOWorld  # type: ignore

                m = YOLOWorld(model_name)
                safe_cls = _sanitize_world_classes(getattr(self.primary_engine, "classes", []))
                if safe_cls and hasattr(m, "set_classes"):
                    m.set_classes(safe_cls)
            else:
                m = YOLO(model_name)
            with self._lock:
                self._cache[model_name] = m
            print(f"[ENSEMBLE] Loaded complementary model: {model_name}")
            return m
        except Exception as exc:
            print(f"[ENSEMBLE WARN] Could not load {model_name}: {exc}")
            return None

    def _predict_single(self, model_obj: Any, model_name: str, frame: Any, conf: float) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        valid_frame = _validate_bgr_frame(frame)
        if valid_frame is None:
            return out
        try:
            device = getattr(self.primary_engine, "device", "cpu")
            with self._lock:
                results = model_obj.predict(source=valid_frame, conf=float(conf), device=device, verbose=False)
            if results:
                res = results[0]
                names = res.names or {}
                boxes = getattr(res, "boxes", None)
                if boxes is not None:
                    for b in boxes:
                        cls_id = int(b.cls[0].item())
                        score = float(b.conf[0].item())
                        xyxy = [round(float(v), 1) for v in b.xyxy[0].detach().cpu().tolist()]
                        out.append({
                            "label": str(names.get(cls_id, cls_id)).lower(),
                            "confidence": round(score, 4),
                            "box": xyxy,
                            "model_used": model_name.replace(".pt", ""),
                        })
        except Exception as exc:
            print(f"[ENSEMBLE WARN] Inference failed on {model_name}: {exc}")
        return out

    def predict(self, frame: Any, conf: float = 0.28, iou_thr: float = 0.50, enable_tta: bool = False) -> dict[str, Any]:
        frame = _validate_bgr_frame(frame)
        if frame is None:
            return {"detections": [], "models_invoked": [], "masks": [], "skeletons": [], "obb_polys": [], "top_classes": []}
        primary_name = self.primary_engine.model_name
        raw_primary = self.primary_engine.predict_frame_sync(frame, conf=conf)
        by_model: dict[str, list[dict[str, Any]]] = {
            primary_name: [
                {"label": d.label, "confidence": d.confidence, "box": d.box, "model_used": primary_name.replace(".pt", "")}
                for d in raw_primary
            ]
        }

        if enable_tta and frame is not None:
            try:
                import cv2  # type: ignore

                w_img = int(frame.shape[1])
                flipped = cv2.flip(frame, 1)
                raw_flip = self.primary_engine.predict_frame_sync(flipped, conf=conf)
                tta_items: list[dict[str, Any]] = []
                for d in raw_flip:
                    b = d.box
                    tta_items.append({
                        "label": d.label,
                        "confidence": d.confidence,
                        "box": [round(float(w_img - b[2]), 1), round(float(b[1]), 1), round(float(w_img - b[0]), 1), round(float(b[3]), 1)],
                        "model_used": f"{primary_name.replace('.pt', '')}-TTA",
                    })
                if tta_items:
                    by_model[f"{primary_name}_tta"] = tta_items
            except Exception:
                pass

        if self.ensemble_enabled:
            for comp_name in self.complementary_models:
                if comp_name == primary_name:
                    continue
                extra = self._get_extra_model(comp_name)
                if extra is not None:
                    by_model[comp_name] = self._predict_single(extra, comp_name, frame, conf)

        fused = weighted_boxes_fusion(by_model, weights=self.weights, iou_thr=iou_thr, skip_box_thr=max(0.1, conf * 0.6))

        masks_poly: list[list[list[float]]] = []
        skeletons: list[list[tuple[float, float, float]]] = []
        obb_polys: list[list[list[float]]] = []
        top_classes: list[str] = []

        device = getattr(self.primary_engine, "device", "cpu")
        if self.overlays.get("seg"):
            m = self._get_extra_model("yolo26n-seg.pt")
            if m is not None:
                try:
                    res = m.predict(source=frame, conf=conf, device=device, verbose=False)
                    if res and getattr(res[0], "masks", None) is not None:
                        for xy in res[0].masks.xy[:20]:
                            masks_poly.append(xy.tolist())
                except Exception:
                    pass

        if self.overlays.get("pose"):
            m = self._get_extra_model("yolo26n-pose.pt")
            if m is not None:
                try:
                    res = m.predict(source=frame, conf=conf, device=device, verbose=False)
                    if res and getattr(res[0], "keypoints", None) is not None:
                        kdata = res[0].keypoints.data.tolist()
                        for person_kps in kdata[:12]:
                            skeletons.append([(float(p[0]), float(p[1]), float(p[2])) for p in person_kps])
                except Exception:
                    pass

        if self.overlays.get("obb"):
            m = self._get_extra_model("yolo26n-obb.pt")
            if m is not None:
                try:
                    res = m.predict(source=frame, conf=conf, device=device, verbose=False)
                    if res and getattr(res[0], "obb", None) is not None:
                        for poly in res[0].obb.xyxyxyxy.tolist()[:20]:
                            obb_polys.append(poly)
                except Exception:
                    pass

        if self.overlays.get("cls"):
            m = self._get_extra_model("yolo26n-cls.pt")
            if m is not None:
                try:
                    res = m.predict(source=frame, device=device, verbose=False)
                    if res and getattr(res[0], "probs", None) is not None:
                        names = res[0].names or {}
                        for tid in res[0].probs.top5[:3]:
                            top_classes.append(f"{names.get(int(tid), tid)} ({int(float(res[0].probs.data[int(tid)]) * 100)}%)")
                except Exception:
                    pass

        return {
            "detections": fused,
            "models_invoked": list(by_model.keys()),
            "masks": masks_poly,
            "skeletons": skeletons,
            "obb_polys": obb_polys,
            "top_classes": top_classes,
        }

    def draw_task_overlays(
        self,
        frame: Any,
        masks: list[list[list[float]]],
        skeletons: list[list[tuple[float, float, float]]],
        obb_polys: list[list[list[float]]],
        top_classes: list[str],
    ) -> Any:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        out = frame.copy()
        if masks:
            overlay = out.copy()
            for poly in masks:
                if len(poly) >= 3:
                    pts = np.array(poly, dtype=np.int32)
                    cv2.fillPoly(overlay, [pts], (247, 85, 168))
            out = cv2.addWeighted(overlay, 0.32, out, 0.68, 0)

        for kps in skeletons:
            for a, b in COCO_SKELETON:
                if a < len(kps) and b < len(kps) and kps[a][2] > 0.35 and kps[b][2] > 0.35:
                    cv2.line(out, (int(kps[a][0]), int(kps[a][1])), (int(kps[b][0]), int(kps[b][1])), (16, 185, 129), 2, cv2.LINE_AA)
            for x, y, c in kps:
                if c > 0.35:
                    cv2.circle(out, (int(x), int(y)), 3, (56, 189, 248), -1, cv2.LINE_AA)

        for poly in obb_polys:
            pts = np.array(poly, dtype=np.int32)
            cv2.polylines(out, [pts], True, (234, 179, 8), 2, cv2.LINE_AA)

        if top_classes:
            label = "CLS: " + " · ".join(top_classes)
            h = out.shape[0]
            cv2.rectangle(out, (10, max(10, h - 38)), (min(out.shape[1] - 10, 18 + len(label) * 8), max(38, h - 10)), (11, 17, 32), -1)
            cv2.putText(out, label, (16, max(28, h - 19)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (226, 232, 240), 1, cv2.LINE_AA)

        return out
