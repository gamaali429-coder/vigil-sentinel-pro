#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Real Multi-Person Face Recognition Engine (InsightFace buffalo_l 512-D ArcFace)
=============================================================================
- Detects EVERY face in a frame independently (SCRFD det_10g via InsightFace)
- Automatic multi-scale pass (640x640 + 1024x1024 for group/distant photos)
- Extracts 512-D L2-normalized ArcFace embeddings per detected face
- Matches each face independently against enrolled gallery entries
- Never hides fallback mode: reports exact active engine name & embedding dim
"""

from __future__ import annotations

import collections
import math
import os
import threading
import time
from pathlib import Path
from typing import Any


def _softmax2(a: float, b: float) -> tuple[float, float]:
    m = max(a, b)
    ea, eb = math.exp(a - m), math.exp(b - m)
    s = ea + eb
    return (ea / s, eb / s) if s > 0 else (0.5, 0.5)


def _preprocess_dynamic_frame(img: Any) -> Any:
    """Gentle adaptive brightness/sharpness boost for dim or motion-blurred frames."""
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        mean_br = float(np.mean(gray))
        blur_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        out = img
        if mean_br < 65.0:
            lab = cv2.cvtColor(out, cv2.COLOR_BGR2LAB)
            l, a, b = cv2.split(lab)
            clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
            out = cv2.cvtColor(cv2.merge((clahe.apply(l), a, b)), cv2.COLOR_LAB2BGR)
        if blur_var < 75.0:
            blur = cv2.GaussianBlur(out, (0, 0), 1.2)
            out = cv2.addWeighted(out, 1.35, blur, -0.35, 0)
        return out
    except Exception:
        return img


def _run_calibrated_genderage(app: Any, img: Any, face: Any) -> dict[str, Any]:
    """
    2-view TTA (original + horizontal mirror) directly on InsightFace `genderage.onnx`
    raw logits to produce calibrated Male/Female softmax probabilities & sharper age estimates.
    """
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore
        from insightface.utils import face_align  # type: ignore

        ga_model = (getattr(app, "models", None) or {}).get("genderage")
        bbox = face.bbox
        w_b = max(1.0, float(bbox[2] - bbox[0]))
        h_b = max(1.0, float(bbox[3] - bbox[1]))
        min_dim = min(w_b, h_b)

        # Compute crop sharpness on the original image
        ih, iw = img.shape[:2]
        cx1, cy1 = max(0, int(bbox[0])), max(0, int(bbox[1]))
        cx2, cy2 = min(iw, int(bbox[2])), min(ih, int(bbox[3]))
        sharpness = 0.0
        if cx2 > cx1 + 4 and cy2 > cy1 + 4:
            crop_g = cv2.cvtColor(img[cy1:cy2, cx1:cx2], cv2.COLOR_BGR2GRAY)
            sharpness = float(cv2.Laplacian(crop_g, cv2.CV_64F).var())

        if ga_model is None:
            return {
                "raw_gender": getattr(face, "gender", None),
                "raw_age": getattr(face, "age", None),
                "female_prob": 0.5,
                "male_prob": 0.5,
                "sharpness": sharpness,
                "min_dim": min_dim,
                "tta": False,
            }

        center = (bbox[2] + bbox[0]) / 2.0, (bbox[3] + bbox[1]) / 2.0
        scale = ga_model.input_size[0] / (max(w_b, h_b) * 1.5)
        aimg, _ = face_align.transform(img, center, ga_model.input_size[0], scale, 0)
        aimg_flip = cv2.flip(aimg, 1)
        in_size = tuple(aimg.shape[0:2][::-1])
        mean = (ga_model.input_mean, ga_model.input_mean, ga_model.input_mean)

        preds = []
        for view in (aimg, aimg_flip):
            blob = cv2.dnn.blobFromImage(view, 1.0 / ga_model.input_std, in_size, mean, swapRB=True)
            out = ga_model.session.run(ga_model.output_names, {ga_model.input_name: blob})[0][0]
            if len(out) == 3:
                preds.append(out)
        if not preds:
            raise RuntimeError("Unexpected genderage output shape")

        avg_f_logit = float(sum(float(p[0]) for p in preds) / len(preds))
        avg_m_logit = float(sum(float(p[1]) for p in preds) / len(preds))
        avg_age = float(sum(float(p[2]) * 100.0 for p in preds) / len(preds))
        female_prob, male_prob = _softmax2(avg_f_logit, avg_m_logit)
        return {
            "raw_gender": 1 if male_prob >= female_prob else 0,
            "raw_age": avg_age,
            "female_prob": female_prob,
            "male_prob": male_prob,
            "sharpness": sharpness,
            "min_dim": min_dim,
            "tta": True,
        }
    except Exception:
        g = getattr(face, "gender", None)
        return {
            "raw_gender": g,
            "raw_age": getattr(face, "age", None),
            "female_prob": 0.0 if g == 1 else (1.0 if g == 0 else 0.5),
            "male_prob": 1.0 if g == 1 else (0.0 if g == 0 else 0.5),
            "sharpness": 50.0,
            "min_dim": 64.0,
            "tta": False,
        }


class DemographicSmoother:
    """Per-camera 5-frame rolling spatial smoother for stable Male/Female & Age during live motion."""

    def __init__(self, window: int = 5, iou_match: float = 0.35) -> None:
        self.window = window
        self.iou_match = iou_match
        self._tracks: dict[str, dict[str, Any]] = {}
        self._next_id = 1
        self._lock = threading.Lock()

    def smooth(self, camera_key: str, box: list[float], male_prob: float, female_prob: float, age: float | None) -> tuple[float, float, float | None]:
        now = time.time()
        with self._lock:
            stale = [k for k, v in self._tracks.items() if v["cam"] == camera_key and now - v["ts"] > 4.0]
            for k in stale:
                self._tracks.pop(k, None)
            best_k = None
            best_iou = 0.0
            for k, v in self._tracks.items():
                if v["cam"] != camera_key:
                    continue
                sc = _iou(box, v["box"])
                if sc > best_iou:
                    best_iou = sc
                    best_k = k
            if best_k and best_iou >= self.iou_match:
                tr = self._tracks[best_k]
                tr["box"] = box
                tr["ts"] = now
            else:
                best_k = f"{camera_key}:d{self._next_id}"
                self._next_id += 1
                tr = {"cam": camera_key, "box": box, "ts": now, "samples": collections.deque(maxlen=self.window)}
                self._tracks[best_k] = tr
            tr["samples"].append((male_prob, female_prob, age))
            s = list(tr["samples"])
            avg_m = sum(x[0] for x in s) / len(s)
            avg_f = sum(x[1] for x in s) / len(s)
            ages = [x[2] for x in s if x[2] is not None]
            avg_age = (sum(ages) / len(ages)) if ages else None
            return avg_m, avg_f, avg_age


def classify_demographics(
    raw_gender: Any,
    raw_age: Any,
    det_score: float = 0.0,
    conf_threshold: float = 60.0,
    male_prob: float | None = None,
    female_prob: float | None = None,
    sharpness: float = 80.0,
    min_dim: float = 64.0,
    gender_conf_threshold: float = 68.0,
) -> dict[str, Any]:
    """
    Explicitly distinguishes Male vs Female using calibrated TTA softmax probabilities
    and tunes age precision with sharpness/face-size quality gating.
    Returns 'Not sure' when confidence or face quality is below threshold to prevent misidentification.
    """
    det_pct = round(min(97.0, max(30.0, float(det_score) * 100.0)), 1)
    size_q = min(1.0, max(0.35, float(min_dim) / 72.0))
    sharp_q = min(1.0, max(0.45, float(sharpness) / 60.0))
    quality_factor = 0.55 + 0.25 * size_q + 0.20 * sharp_q

    if male_prob is not None and female_prob is not None:
        m_pct = round(max(0.0, min(100.0, float(male_prob) * 100.0)), 1)
        f_pct = round(max(0.0, min(100.0, float(female_prob) * 100.0)), 1)
    elif raw_gender is not None:
        try:
            is_m = int(raw_gender) == 1
            m_pct, f_pct = (det_pct, round(100.0 - det_pct, 1)) if is_m else (round(100.0 - det_pct, 1), det_pct)
        except Exception:
            m_pct, f_pct = 50.0, 50.0
    else:
        m_pct, f_pct = 50.0, 50.0

    raw_g_conf = max(m_pct, f_pct)
    g_conf = round(min(98.0, raw_g_conf * (0.75 + 0.25 * size_q)), 1)
    gender_ok = (g_conf >= gender_conf_threshold) and (min_dim >= 32.0)
    if gender_ok and m_pct > f_pct:
        gender_label = "Male"
        is_male: bool | None = True
    elif gender_ok and f_pct > m_pct:
        gender_label = "Female"
        is_male = False
    else:
        gender_label = "Not sure"
        is_male = None

    age_conf = round(min(96.0, max(25.0, det_pct * quality_factor)), 1)
    age_ok = raw_age is not None and age_conf >= conf_threshold and min_dim >= 32.0
    if not age_ok:
        return {
            "enabled": True,
            "gender_label": gender_label,
            "male_prob_pct": m_pct,
            "female_prob_pct": f_pct,
            "gender_confidence_pct": g_conf,
            "category": "Not sure" if gender_label == "Not sure" else gender_label,
            "estimated_age": None,
            "estimated_age_range": "Not sure",
            "age_confidence_pct": age_conf,
            "gender_raw": 1 if is_male is True else (0 if is_male is False else None),
            "confidence_pct": age_conf,
            "below_threshold": True,
            "label": "Not sure" if gender_label == "Not sure" else f"{gender_label} ({int(round(g_conf))}%) · Age not sure",
        }

    age_f = max(0.0, float(raw_age))
    age_i = int(round(age_f))
    if age_f < 4:
        cat = "Baby"
        age_range = f"{max(0, age_i - 1)}–{age_i + 1}"
    elif age_f < 13:
        cat = "Boy" if is_male is True else ("Girl" if is_male is False else "Child")
        age_range = f"{max(4, age_i - 2)}–{min(12, age_i + 2)}"
    elif age_f < 20:
        cat = "Teenager (Boy)" if is_male is True else ("Teenager (Girl)" if is_male is False else "Teenager")
        age_range = f"{max(13, age_i - 2)}–{min(19, age_i + 2)}"
    elif age_f < 60:
        cat = "Man" if is_male is True else ("Woman" if is_male is False else "Adult")
        age_range = f"{max(20, age_i - 3)}–{min(59, age_i + 3)}"
    else:
        cat = "Old Man" if is_male is True else ("Old Lady" if is_male is False else "Senior")
        age_range = f"{max(60, age_i - 4)}–{age_i + 4}"

    return {
        "enabled": True,
        "gender_label": gender_label,
        "male_prob_pct": m_pct,
        "female_prob_pct": f_pct,
        "gender_confidence_pct": g_conf,
        "category": cat,
        "estimated_age": age_i,
        "estimated_age_range": age_range,
        "age_confidence_pct": age_conf,
        "gender_raw": 1 if is_male is True else (0 if is_male is False else None),
        "confidence_pct": round((g_conf + age_conf) / 2.0, 1),
        "below_threshold": False,
        "label": f"{cat} · {gender_label} ({int(round(g_conf))}%) · Est. {age_i}y ({int(round(age_conf))}%)",
    }


def _iou(a: list[float], b: list[float]) -> float:
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    aa = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
    ab = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (aa + ab - inter)


class InsightFaceEngine:
    """Thread-safe wrapper around InsightFace FaceAnalysis (buffalo_l)."""

    def __init__(self, model_name: str = "buffalo_l", det_size: tuple[int, int] = (640, 640)) -> None:
        self.model_name = model_name
        self.det_size = det_size
        self.app: Any = None
        self.app_hires: Any = None
        self.backend_name = "unavailable"
        self.embedding_dim = 0
        self.load_error: str | None = None
        self._lock = threading.Lock()
        self._demo_smoother = DemographicSmoother(window=5)
        self._init_model()

    def _init_model(self) -> None:
        try:
            import onnxruntime as ort  # type: ignore
            from insightface.app import FaceAnalysis  # type: ignore

            available = ort.get_available_providers()
            providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in available] or ["CPUExecutionProvider"]

            model_root = str(Path(__file__).resolve().parent.parent / "world_sentinel_outputs" / "models" / "insightface")
            Path(model_root).mkdir(parents=True, exist_ok=True)
            app = FaceAnalysis(name=self.model_name, root=model_root, providers=providers)
            ctx_id = 0 if "CUDAExecutionProvider" in providers else -1
            app.prepare(ctx_id=ctx_id, det_size=self.det_size, det_thresh=0.35)
            self.app = app
            self.embedding_dim = 512
            prov_label = "CUDA" if "CUDAExecutionProvider" in providers else "CPU"
            self.backend_name = f"InsightFace {self.model_name} (512-D ArcFace · {prov_label})"
            self.load_error = None
        except Exception as exc:
            self.app = None
            self.embedding_dim = 0
            self.backend_name = "fallback_opencv_haar"
            self.load_error = str(exc)

    @property
    def ready(self) -> bool:
        return self.app is not None

    def _ensure_hires(self) -> Any:
        if self.app_hires is not None:
            return self.app_hires
        if self.app is None:
            return None
        try:
            import onnxruntime as ort  # type: ignore
            from insightface.app import FaceAnalysis  # type: ignore

            available = ort.get_available_providers()
            providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in available] or ["CPUExecutionProvider"]
            ctx_id = 0 if "CUDAExecutionProvider" in providers else -1
            model_root = str(Path(__file__).resolve().parent.parent / "world_sentinel_outputs" / "models" / "insightface")
            hires = FaceAnalysis(name=self.model_name, root=model_root, providers=providers)
            hires.prepare(ctx_id=ctx_id, det_size=(1024, 1024), det_thresh=0.30)
            self.app_hires = hires
        except Exception:
            self.app_hires = None
        return self.app_hires

    def detect_and_embed_all(self, img: Any, multiscale: bool = False, camera_key: str | None = None) -> list[dict[str, Any]]:
        """
        Detects every face in `img` (with dynamic-movement sharpening/CLAHE) and returns:
          { box, det_score, demographics (TTA Male/Female + calibrated Age), embedding (512-D) }
        """
        if self.app is None or img is None or getattr(img, "size", 0) == 0:
            return []

        work_img = _preprocess_dynamic_frame(img)
        h, w = work_img.shape[:2]
        results: list[dict[str, Any]] = []

        def _build_entry(active_app: Any, f: Any) -> dict[str, Any] | None:
            emb = getattr(f, "normed_embedding", None)
            if emb is None:
                return None
            box = [
                round(max(0.0, float(f.bbox[0])), 1),
                round(max(0.0, float(f.bbox[1])), 1),
                round(min(float(w), float(f.bbox[2])), 1),
                round(min(float(h), float(f.bbox[3])), 1),
            ]
            d_score = round(float(getattr(f, "det_score", 0.0)), 4)
            ga = _run_calibrated_genderage(active_app, work_img, f)
            mp, fp, age_v = float(ga["male_prob"]), float(ga["female_prob"]), ga["raw_age"]
            if camera_key:
                mp, fp, age_v = self._demo_smoother.smooth(camera_key, box, mp, fp, float(age_v) if age_v is not None else None)
            demo = classify_demographics(
                ga["raw_gender"],
                age_v,
                det_score=d_score,
                male_prob=mp,
                female_prob=fp,
                sharpness=float(ga["sharpness"]),
                min_dim=float(ga["min_dim"]),
            )
            return {
                "box": box,
                "det_score": d_score,
                "demographics": demo,
                "embedding": [round(float(v), 6) for v in emb.tolist()],
            }

        with self._lock:
            faces = self.app.get(work_img) or []
            for f in faces:
                entry = _build_entry(self.app, f)
                if entry is not None:
                    results.append(entry)

            if multiscale and max(h, w) >= 700:
                hires = self._ensure_hires()
                if hires is not None:
                    h_faces = hires.get(work_img) or []
                    for f in h_faces:
                        box = [
                            round(max(0.0, float(f.bbox[0])), 1),
                            round(max(0.0, float(f.bbox[1])), 1),
                            round(min(float(w), float(f.bbox[2])), 1),
                            round(min(float(h), float(f.bbox[3])), 1),
                        ]
                        if any(_iou(box, r["box"]) >= 0.45 for r in results):
                            continue
                        entry = _build_entry(hires, f)
                        if entry is not None:
                            results.append(entry)

        # Sort left-to-right for stable indexing in group photos
        results.sort(key=lambda r: (r["box"][0], r["box"][1]))
        return results

    def embed_primary_face(self, img: Any) -> tuple[list[float], list[float] | None, float]:
        """Returns (embedding, box, det_score) for the largest detected face (640 first, 1024 fallback)."""
        faces = self.detect_and_embed_all(img, multiscale=False)
        if not faces:
            faces = self.detect_and_embed_all(img, multiscale=True)
        if not faces:
            return [], None, 0.0
        # Pick largest face area
        best = max(faces, key=lambda f: max(0.0, f["box"][2] - f["box"][0]) * max(0.0, f["box"][3] - f["box"][1]))
        return best["embedding"], best["box"], best["det_score"]

    def status(self) -> dict[str, Any]:
        return {
            "ready": self.ready,
            "engine": self.backend_name,
            "model_name": self.model_name,
            "embedding_dim": self.embedding_dim,
            "load_error": self.load_error,
        }


def parse_id_and_name(folder_name: str, fallback_filename: str = "") -> tuple[str, str]:
    """
    Extracts (entity_id, full_name) from dataset naming conventions:
      - `79209_Muhammad_Abdullah_Ali/` -> ("79209", "Muhammad Abdullah Ali")
      - `79209/` containing `79209_Muhammad_Abdullah_Ali_01_front.jpg` -> ("79209", "Muhammad Abdullah Ali")
      - `STU-01_Ayesha_Siddiqui/` -> ("STU-01", "Ayesha Siddiqui")
    """
    import re

    clean = folder_name.strip()
    m = re.match(r"^(\d{2,}|[A-Za-z]{2,5}-\d{2,})[_\-\s]+(.+)$", clean)
    if m:
        return m.group(1).strip(), re.sub(r"[_\-]+", " ", m.group(2)).strip()

    if fallback_filename:
        stem = Path(fallback_filename).stem
        m2 = re.match(r"^(\d{2,})[_\-\s]+(.+?)(?:[_\-]\d{2}(?:[_\-].*)?)?$", stem)
        if m2:
            name_part = re.sub(r"_(front|side|left|right|top|angle|smile|neutral|crop|up|\d+).*$", "", m2.group(2), flags=re.IGNORECASE)
            return m2.group(1).strip(), re.sub(r"[_\-]+", " ", name_part).strip() or clean

    return clean, re.sub(r"[_\-]+", " ", clean).strip()
