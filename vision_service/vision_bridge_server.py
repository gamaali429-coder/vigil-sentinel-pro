#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Python FastAPI Vision Bridge Server (Port 8001)
====================================================================
Dual-service vision, tracking, 7-layer realism filtering, real-time compliance %,
universal file training, roster parsing, and camera watchdog server.

Features:
  * Ultralytics YOLO26 Unified Engine (yolo26n.pt / yolo26n-seg.pt / yolo26n-pose.pt)
    with automatic YOLOWorld open-vocab hot-reloading and TensorRT/OpenVINO/ONNX selection
  * Decoupled 2-slot camera ring buffer per camera thread (drops stale frames -> zero lag)
  * Exponential-backoff Camera Watchdog (1s -> 2s -> 5s -> 15s)
  * Thread-safe single-worker lock around model set_classes() and predict()
  * Shared-secret X-Service-Secret authentication
  * Endpoints: GET /health, GET /stream/{camera_id}, POST /sync-config,
               POST /detect, POST /ingest-universal, POST /parse-roster

Self-test (no GPU/weights required):
  python vision_service/vision_bridge_server.py --selftest

Run server:
  python vision_service/vision_bridge_server.py --host 127.0.0.1 --port 8001
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import collections
import concurrent.futures
import gc
import json
import os
import re
import sys
import threading
import time
import urllib.request
import warnings
from pathlib import Path
from typing import Any

# Silence noisy upstream FutureWarnings from InsightFace/skimage
warnings.filterwarnings("ignore", category=FutureWarning, module="insightface")
warnings.filterwarnings("ignore", category=FutureWarning, module="skimage")


def sanitize_vocab_classes(raw_classes: list[Any] | None, fallback: list[str] | None = None) -> list[str]:
    """Safely cleans open-vocabulary prompts: strips bad chars, removes empties/dupes, caps at 200."""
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
    return out or list(fallback or DEFAULT_CLASSES)


def validate_and_normalize_bgr_frame(frame: Any) -> Any | None:
    """Validates frame shape/dtype/emptiness and normalizes grayscale/BGRA to contiguous uint8 BGR."""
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


def to_json_safe(obj: Any) -> Any:
    """Recursively converts PyTorch tensors and NumPy scalars/arrays to strict JSON-safe Python primitives."""
    if obj is None or isinstance(obj, (bool, int, float, str)):
        return obj
    if isinstance(obj, Path):
        return str(obj)
    if isinstance(obj, dict):
        return {str(k): to_json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple, set)):
        return [to_json_safe(v) for v in obj]
    # PyTorch Tensor / NumPy ndarray
    if hasattr(obj, "detach") and hasattr(obj, "cpu") and hasattr(obj, "tolist"):
        try:
            return to_json_safe(obj.detach().cpu().tolist())
        except Exception:
            pass
    if hasattr(obj, "item") and callable(obj.item):
        try:
            return to_json_safe(obj.item())
        except Exception:
            pass
    if hasattr(obj, "tolist") and callable(obj.tolist):
        try:
            return to_json_safe(obj.tolist())
        except Exception:
            pass
    return str(obj)

# Ensure sibling modules import cleanly whether run from root or vision_service/
HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from all_weather_pipeline import (  # noqa: E402
    FrameStabilizer,
    class_aware_soft_nms,
    classify_visibility_badge,
    classify_weather_condition,
    restore_all_weather,
    run_three_zone_detection,
)
from compliance_engine import LiveComplianceEngine  # noqa: E402
from custom_ai_factory import CustomAIFactory  # noqa: E402
from dataset_autoloader import ScalableVectorIndex, parse_structured_table_fuzzy  # noqa: E402
from event_capture import EventCaptureManager  # noqa: E402
from executive_report_generator import generate_executive_pdf, generate_executive_xlsx  # noqa: E402
from model_registry import install_model as registry_install_model, list_models as registry_list_models  # noqa: E402
from pdf_cv_extractor import extract_pdf_cv  # noqa: E402
from self_learning import SelfLearningEngine  # noqa: E402
from structure_analyzer import StructureAnalyzer  # noqa: E402
from video_recorder import DualTierVideoRecorder  # noqa: E402
from face_attendance import FaceAttendanceEngine  # noqa: E402
from hardware_telemetry import StructuredJsonLogger, collect_hardware_telemetry  # noqa: E402
from liveness_ocr_engine import CrossCameraReIDTracker, check_face_liveness, scan_ocr_and_codes  # noqa: E402
from ml_forecaster import holt_winters_forecast, score_multivariate_anomaly  # noqa: E402
from omni_file_ingestor import OmniAsyncJobQueue, ingest_omni_file, verify_magic_bytes  # noqa: E402
from omni_sound_engine import OmniSoundEngine, encode_wav_bytes  # noqa: E402
from storage_lifecycle import StorageLifecycleManager  # noqa: E402
from mass_stream_scheduler import MassStreamScheduler, VirtualMediaCameraWorker  # noqa: E402
from onvif_bulk_discover import (  # noqa: E402
    cidr_subnet_netscan,
    discover_adb_usb_phones,
    ws_discovery_multicast,
)
from predictive_guard import (  # noqa: E402
    StreamAntiSpoofGuard,
    TrajectoryTTCPredictor,
    UniversalSoundClassifier,
)
from quality_pipeline import (  # noqa: E402
    assess_image_quality,
    detect_with_sahi_tiling,
    draw_scaled_annotations,
    enhance_low_quality,
    upscale_small_crop,
)
from realism_filter import Detection, SevenLayerRealismFilter  # noqa: E402
from universal_gallery import TemporalIdentitySmoother, UniversalGallery  # noqa: E402
from universal_trainer import (  # noqa: E402
    AutoTrainerWatcher,
    ingest_any_file_sandboxed,
    ingest_universal_file,
    parse_roster_file,
)
from yolo_ensemble import (  # noqa: E402
    MultiYoloEnsembleManager,
    YOLO_MODEL_CATALOG,
    weighted_boxes_fusion,
)

DEFAULT_CLASSES = [
    "person", "mobile phone", "laptop", "charger", "power bank", "earbuds",
    "backpack", "water bottle", "hard hat", "high-vis vest", "safety glasses",
    "safety gloves", "safety boots", "face mask", "fire", "smoke",
    "chemical spill", "car", "motorcycle", "truck", "dog", "cat", "cow", "bird", "face",
]

FREE_POWERFUL_VISION_MODELS = [
    "yolo26l.pt",
    "yolo26m.pt",
    "yolo26s.pt",
    "yolo26n.pt",
    "yolo26l-seg.pt",
    "yolo26l-pose.pt",
    "yoloe-26l-seg.pt",
    "yolov8l-worldv2.pt",
]


def categorize_label(label: str) -> str:
    l = label.lower()
    if any(k in l for k in ("hat", "helmet", "vest", "goggle", "glove", "mask", "boot", "harness", "ppe")):
        return "ppe"
    if any(k in l for k in ("phone", "laptop", "charger", "power bank", "earbud", "tablet", "watch")):
        return "electronics"
    if any(k in l for k in ("face", "student")):
        return "face"
    if any(k in l for k in ("fire", "smoke", "spill", "leak")):
        return "custom"
    return "everyday"


class UnifiedYolo26Engine:
    """Thread-safe YOLO26 + Open-Vocabulary YOLOWorld inference engine."""

    def __init__(self, model_name: str = "yolo26n.pt") -> None:
        self.model_name = model_name
        self.backend = "unavailable"
        self.device = "cpu"
        self.model: Any = None
        self.loaded = False
        self.load_error: str | None = None
        self.classes: list[str] = list(DEFAULT_CLASSES)
        self._lock = threading.Lock()
        self._reload_lock = threading.Lock()
        self.executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        self._load()

    def reload_model(self, new_model_name: str) -> None:
        with self._reload_lock:
            target = (new_model_name or "").strip()
            if not target:
                return
            print(f"[YOLO] Reloading model -> {target}")
            ok = self._load(target_name=target, preserve_on_error=True)
            if ok:
                print(f"[YOLO] Active model switched cleanly to: {self.model_name} ({self.device})")
            else:
                print(f"[YOLO WARN] Reload failed for {target}; keeping active model: {self.model_name}")

    def _detect_device(self) -> tuple[str, str]:
        try:
            import torch  # type: ignore

            if torch.cuda.is_available():
                return "cuda", "PyTorch CUDA / TensorRT-ready"
            mps_mod = getattr(getattr(torch, "backends", None), "mps", None)
            if mps_mod is not None and mps_mod.is_available():
                return "mps", "Apple Metal MPS"
        except Exception:
            pass
        return "cpu", "CPU / OpenVINO-ONNX-ready"

    def _resolve_weight_candidates(self, requested: str) -> list[str]:
        candidates: list[str] = []
        raw = (requested or "yolo26n.pt").strip()
        for item in [raw, "yolo26l.pt", "yolo26n.pt", "yolov8s-worldv2.pt"]:
            if item not in candidates:
                candidates.append(item)
        return candidates

    def _instantiate_model(self, weight_ref: str):
        local_path = (HERE.parent / weight_ref)
        if local_path.is_file():
            sz = local_path.stat().st_size
            if sz < 100_000:
                raise RuntimeError(f"Weight file {local_path.name} appears corrupted/truncated ({sz} bytes)")
            load_target = str(local_path)
        else:
            load_target = weight_ref

        if "world" in weight_ref.lower():
            from ultralytics import YOLOWorld  # type: ignore

            mdl = YOLOWorld(load_target)
            safe_cls = sanitize_vocab_classes(self.classes)
            mdl.set_classes(safe_cls)
            return mdl
        elif "yoloe" in weight_ref.lower():
            from ultralytics import YOLOE  # type: ignore

            return YOLOE(load_target)
        else:
            from ultralytics import YOLO  # type: ignore

            return YOLO(load_target)

    def _load(self, target_name: str | None = None, preserve_on_error: bool = False) -> bool:
        requested = (target_name or self.model_name).strip()
        self.device, self.backend = self._detect_device()
        last_err: str | None = None
        for cand in self._resolve_weight_candidates(requested):
            try:
                new_model = self._instantiate_model(cand)
                with self._lock:
                    old_model = self.model
                    self.model = new_model
                    self.model_name = cand
                    self.loaded = True
                    self.load_error = None
                if old_model is not None:
                    del old_model
                    gc.collect()
                    if self.device == "cuda":
                        try:
                            import torch  # type: ignore

                            torch.cuda.empty_cache()
                        except Exception:
                            pass
                if cand != requested:
                    print(f"[YOLO WARN] Requested '{requested}' unavailable; fell back cleanly to '{cand}'")
                else:
                    print(f"[YOLO] Loaded '{cand}' on {self.device} ({self.backend})")
                return True
            except Exception as exc:
                last_err = f"{cand}: {exc}"
                print(f"[YOLO WARN] Failed to load '{cand}': {exc}")
                if preserve_on_error and self.loaded:
                    self.load_error = last_err
                    return False
        if not preserve_on_error:
            self.loaded = False
        self.load_error = last_err
        return False

    def set_classes(self, new_classes: list[str]) -> list[str]:
        cleaned = sanitize_vocab_classes(new_classes)
        with self._lock:
            self.classes = cleaned
            if self.loaded and self.model is not None and hasattr(self.model, "set_classes"):
                try:
                    self.model.set_classes(self.classes)
                except Exception as exc:
                    print(f"[YOLO-World WARN] set_classes failed safely: {exc}")
            return list(self.classes)

    def predict_frame_sync(self, frame: Any, conf: float = 0.28, classes: list[str] | None = None) -> list[Detection]:
        if not self.loaded or self.model is None:
            return []
        valid_frame = validate_and_normalize_bgr_frame(frame)
        if valid_frame is None:
            return []
        # Dynamic-movement calibration: gentle CLAHE/unsharp boost when frame is dim or motion-blurred
        work_frame = valid_frame
        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            gray = cv2.cvtColor(valid_frame, cv2.COLOR_BGR2GRAY)
            if float(np.mean(gray)) < 58.0:
                lab = cv2.cvtColor(valid_frame, cv2.COLOR_BGR2LAB)
                l, a, b = cv2.split(lab)
                clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
                work_frame = cv2.cvtColor(cv2.merge((clahe.apply(l), a, b)), cv2.COLOR_LAB2BGR)
            if float(cv2.Laplacian(gray, cv2.CV_64F).var()) < 55.0:
                bl = cv2.GaussianBlur(work_frame, (0, 0), 1.1)
                work_frame = cv2.addWeighted(work_frame, 1.3, bl, -0.3, 0)
        except Exception:
            work_frame = valid_frame
        eff_conf = max(0.22, min(float(conf), 0.35))
        try:
            with self._lock:
                if classes and hasattr(self.model, "set_classes"):
                    safe_cls = sanitize_vocab_classes(classes)
                    if set(safe_cls) != set(self.classes):
                        self.classes = safe_cls
                        try:
                            self.model.set_classes(self.classes)
                        except Exception as exc:
                            print(f"[YOLO-World WARN] Runtime set_classes skipped: {exc}")
                results = self.model.predict(source=work_frame, conf=eff_conf, iou=0.45, device=self.device, verbose=False)
        except Exception as exc:
            print(f"[YOLO WARN] predict_frame_sync failed on {self.model_name}: {exc}")
            return []

        dets: list[Detection] = []
        if results:
            res = results[0]
            names = res.names or {}
            boxes = getattr(res, "boxes", None)
            if boxes is not None:
                for idx, b in enumerate(boxes):
                    try:
                        cls_id = int(b.cls[0].item())
                        label = str(names.get(cls_id, cls_id)).lower()
                        score = float(b.conf[0].item())
                        xyxy = [round(float(v), 1) for v in b.xyxy[0].detach().cpu().tolist()]
                        tid = f"t-{int(b.id[0].item())}" if getattr(b, "id", None) is not None else f"t-{idx}"
                        dets.append(
                            Detection(
                                label=label,
                                confidence=round(score, 4),
                                box=xyxy,
                                track_id=tid,
                                category=categorize_label(label),
                            )
                        )
                    except Exception:
                        continue
        return dets


class RingBufferCameraWorker:
    """Decoupled 2-slot ring buffer + jitter-tolerant IP/RTSP reconnect + continuous 24/7 buffer feed."""

    BACKOFFS = (1.0, 2.0, 4.0, 8.0)

    def __init__(
        self,
        camera_id: str,
        source: Any,
        engine: UnifiedYolo26Engine,
        compliance: LiveComplianceEngine,
        flags_getter: Any,
        source_kind: str = "ip_cctv",
        sub_stream_url: str = "",
        name: str = "",
        video_recorder: Any = None,
    ) -> None:
        self.camera_id = camera_id
        self.source = source
        self.name = name or camera_id
        self.source_kind = source_kind or "ip_cctv"
        self.sub_stream_url = sub_stream_url or ""
        self.engine = engine
        self.compliance = compliance
        self.flags_getter = flags_getter
        self.video_recorder = video_recorder
        self.ring: collections.deque[Any] = collections.deque(maxlen=2)
        self.latest_jpeg: bytes = b""
        self.latest_sub_jpeg: bytes = b""
        self.health = "OFFLINE"
        self.fps = 0.0
        self.motion_score = 0.0
        self.tier = "IDLE_BASELINE"
        self.paused = False
        self.fail_streak = 0
        self._stop = threading.Event()
        self._lock = threading.Lock()

    def pause(self) -> None:
        self.paused = True
        if self.health == "ONLINE":
            self.health = "PAUSED"

    def resume(self) -> None:
        self.paused = False
        if self.health == "PAUSED":
            self.health = "ONLINE"

    def start(self) -> None:
        threading.Thread(target=self._reader_loop, daemon=True, name=f"reader-{self.camera_id}").start()
        threading.Thread(target=self._infer_loop, daemon=True, name=f"infer-{self.camera_id}").start()

    def stop(self) -> None:
        self._stop.set()

    def _reader_loop(self) -> None:
        import cv2  # type: ignore

        os.environ.setdefault(
            "OPENCV_FFMPEG_CAPTURE_OPTIONS",
            "rtsp_transport;tcp|stimeout;5000000|max_delay;500000|buffer_size;1024000",
        )
        attempt = 0
        target_interval = 1.0 / 15.0
        while not self._stop.is_set():
            src_str = str(self.source).strip()
            src = int(src_str) if src_str.isdigit() else src_str
            is_net = isinstance(src, str) and src.lower().startswith(("rtsp://", "rtsps://", "http://", "https://", "rtmp://"))
            if is_net and hasattr(cv2, "CAP_FFMPEG"):
                cap = cv2.VideoCapture(src, cv2.CAP_FFMPEG)
                if not cap.isOpened():
                    cap = cv2.VideoCapture(src)
            else:
                cap = cv2.VideoCapture(src)
            if not cap.isOpened():
                self.health = "RECONNECTING"
                wait = self.BACKOFFS[min(attempt, len(self.BACKOFFS) - 1)]
                attempt += 1
                self._stop.wait(wait)
                continue

            self.health = "ONLINE"
            attempt = 0
            self.fail_streak = 0
            try:
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
                    cap.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000)
                if hasattr(cv2, "CAP_PROP_READ_TIMEOUT_MSEC"):
                    cap.set(cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000)
            except Exception:
                pass
            while not self._stop.is_set():
                t_start = time.perf_counter()
                ok, frame = cap.read()
                if not ok or frame is None:
                    self.fail_streak += 1
                    # Tolerate up to 8 transient dropped frames before entering RECONNECTING
                    if self.fail_streak < 8:
                        self._stop.wait(0.05)
                        continue
                    self.health = "RECONNECTING"
                    break
                self.fail_streak = 0
                if self.health != "ONLINE" and not self.paused:
                    self.health = "ONLINE"
                # 2-slot ring buffer automatically discards stale frames -> zero lag
                self.ring.append(frame)
                if self.video_recorder is not None:
                    try:
                        self.video_recorder.push_frame(self.camera_id, frame)
                    except Exception:
                        pass
                rem = target_interval - (time.perf_counter() - t_start)
                if rem > 0.002:
                    self._stop.wait(rem)
            cap.release()
        self.health = "OFFLINE"

    def _status_jpeg(self, message: str) -> bytes:
        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            canvas = np.zeros((360, 640, 3), dtype=np.uint8)
            canvas[:] = (22, 17, 11)
            cv2.rectangle(canvas, (12, 12), (628, 348), (65, 85, 110), 2)
            cv2.putText(canvas, f"CAMERA: {self.camera_id}", (28, 148), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (220, 232, 245), 2)
            cv2.putText(canvas, message[:56], (28, 195), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (56, 189, 248), 2)
            cv2.putText(canvas, f"HEALTH: {self.health}", (28, 240), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (148, 163, 184), 1)
            ok, jpg = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
            return jpg.tobytes() if ok else b""
        except Exception:
            return b""

    def _infer_loop(self) -> None:
        import cv2  # type: ignore

        last_placeholder = 0.0
        while not self._stop.is_set():
            if self.paused:
                self._stop.wait(0.15)
                continue
            if not self.ring:
                now = time.time()
                if now - last_placeholder >= 1.0:
                    last_placeholder = now
                    msg = f"Connecting to {self.camera_id}..." if self.health != "OFFLINE" else "Stream offline — waiting..."
                    ph = self._status_jpeg(msg)
                    if ph:
                        with self._lock:
                            self.latest_jpeg = ph
                self._stop.wait(0.1)
                continue
            try:
                t0 = time.perf_counter()
                frame = validate_and_normalize_bgr_frame(self.ring[-1])
                if frame is None:
                    self._stop.wait(0.08)
                    continue
                flags = self.flags_getter()
                raw = self.engine.predict_frame_sync(frame, conf=0.28)
                h, w = frame.shape[:2]
                filtered, _ = self.compliance.realism.filter_detections_with_stats(raw, frame, w, h, self.camera_id, flags)
                for fd in filtered:
                    fx1, fy1, fx2, fy2 = fd.box
                    fd.box = [
                        max(0.0, min(float(w), float(fx1))),
                        max(0.0, min(float(h), float(fy1))),
                        max(0.0, min(float(w), float(fx2))),
                        max(0.0, min(float(h), float(fy2))),
                    ]
                filtered = [fd for fd in filtered if fd.box[2] > fd.box[0] and fd.box[3] > fd.box[1]]
                result = self.compliance.evaluate_frame(filtered, frame, self.camera_id, flags)
                annotated = self.compliance.draw_hud(frame, filtered, result["scores"])
                ok, jpg = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
                sub_jpg = b""
                try:
                    sub = cv2.resize(annotated, (320, 180), interpolation=cv2.INTER_AREA)
                    ok_s, sbuf = cv2.imencode(".jpg", sub, [int(cv2.IMWRITE_JPEG_QUALITY), 58])
                    if ok_s:
                        sub_jpg = sbuf.tobytes()
                except Exception:
                    sub_jpg = b""
                if ok:
                    with self._lock:
                        self.latest_jpeg = jpg.tobytes()
                        if sub_jpg:
                            self.latest_sub_jpeg = sub_jpg
                dt = max(1e-4, time.perf_counter() - t0)
                self.fps = round(1.0 / dt, 1)
            except Exception as exc:
                print(f"[CAM WORKER ERROR] {self.camera_id}: {type(exc).__name__}: {exc}")
                self._stop.wait(0.15)


try:
    from pydantic import BaseModel as _PydanticBaseModel  # type: ignore
except Exception:
    _PydanticBaseModel = object  # type: ignore


class SyncConfigPayload(_PydanticBaseModel):  # type: ignore[misc]
    flags: dict[str, bool] = {}
    classes: list[str] = []
    face_embeddings: list[dict[str, Any]] = []
    hard_negatives: list[dict[str, Any]] = []
    aiKeys: dict[str, str] = {}
    active_model: str | None = None


class TrainModelPayload(_PydanticBaseModel):  # type: ignore[misc]
    jobId: str
    modelKey: str
    modelKind: str
    baseModel: str = "yolo26n.pt"
    epochs: int = 35
    samples: list[dict[str, Any]] = []
    knowledgeChunks: list[dict[str, str]] = []
    systemPersona: str = ""
    useUnslothQlora: bool = False


class DetectPayload(_PydanticBaseModel):  # type: ignore[misc]
    image_base64: str
    classes: list[str] | None = None
    conf: float = 0.28
    camera_name: str = "Browser Webcam"
    camera_key: str | None = None
    auto_capture: bool = True


class UniversalPayload(_PydanticBaseModel):  # type: ignore[misc]
    filename: str
    label: str = ""
    display_name: str = ""
    category: str = "custom"
    content_base64: str


class RosterPayload(_PydanticBaseModel):  # type: ignore[misc]
    filename: str
    content_base64: str


class CameraStartPayload(_PydanticBaseModel):  # type: ignore[misc]
    camera_id: str
    source: str
    name: str = ""


class CameraStopPayload(_PydanticBaseModel):  # type: ignore[misc]
    camera_id: str


class VocabularyPayload(_PydanticBaseModel):  # type: ignore[misc]
    classes: list[str] = []
    add_class: str = ""


class VisionSettingsPayload(_PydanticBaseModel):  # type: ignore[misc]
    auto_enhance_low_quality: bool | None = None
    enable_4k_tiling: bool | None = None
    similarity_threshold: float | None = None
    conf_threshold: float | None = None
    nms_threshold: float | None = None
    precision_mode: str | None = None
    weather_mode: str | None = None
    weather_strength: float | None = None
    range_priority: str | None = None
    enable_tta: bool | None = None
    margin_gap: float | None = None
    enable_stabilizer: bool | None = None


class GalleryEntityPayload(_PydanticBaseModel):  # type: ignore[misc]
    entity_id: str
    full_name: str
    category: str = "person"
    role_or_subcategory: str = ""
    department_or_branch: str = ""
    status: str = "active"
    notes: str = ""
    image_base64: str | None = None
    image_filename: str = "photo.jpg"
    pose: str = "front"


class GalleryUpdatePayload(_PydanticBaseModel):  # type: ignore[misc]
    full_name: str | None = None
    category: str | None = None
    role_or_subcategory: str | None = None
    department_or_branch: str | None = None
    status: str | None = None
    notes: str | None = None
    image_base64: str | None = None
    image_filename: str = "pose.jpg"
    pose: str = "angle"
    images_base64: list[dict[str, str]] | None = None


class DetectCropsPayload(_PydanticBaseModel):  # type: ignore[misc]
    image_base64: str
    camera_name: str = "Smart Upload"
    auto_enhance: bool | None = None
    enable_tiling: bool | None = None
    conf: float | None = None


class ImportZipPayload(_PydanticBaseModel):  # type: ignore[misc]
    filename: str = "dataset.zip"
    content_base64: str
    default_category: str = "person"
    default_role: str = "Student"


class IngestAllPayload(_PydanticBaseModel):  # type: ignore[misc]
    filename: str
    content_base64: str
    label: str = ""
    display_name: str = ""
    category: str = "custom"
    auto_enroll: bool = False


class MobilePushPayload(_PydanticBaseModel):  # type: ignore[misc]
    image_base64: str
    name: str = "Mobile Phone Cam"


class EnsembleConfigPayload(_PydanticBaseModel):  # type: ignore[misc]
    primary_model: str | None = None
    ensemble_enabled: bool | None = None
    complementary_models: list[str] | None = None
    weights: dict[str, float] | None = None
    overlays: dict[str, bool] | None = None


class EnsembleDetectPayload(_PydanticBaseModel):  # type: ignore[misc]
    image_base64: str
    conf: float | None = None
    auto_enhance: bool | None = None
    camera_name: str = "Live Ensemble"


class OmniIngestPayload(_PydanticBaseModel):  # type: ignore[misc]
    filename: str
    content_base64: str
    label: str = ""
    display_name: str = ""
    category: str = "custom"
    auto_enroll: bool = False
    async_mode: bool = False


class LivenessOcrPayload(_PydanticBaseModel):  # type: ignore[misc]
    image_base64: str


class ActiveLearningResolvePayload(_PydanticBaseModel):  # type: ignore[misc]
    action: str = "verify"
    verified_label: str = ""


class ExecutiveReportPayload(_PydanticBaseModel):  # type: ignore[misc]
    format: str = "xlsx"
    sector_label: str = "Enterprise Multi-Sector"
    audit_chain_hash: str = "GENESIS_VIGIL_SENTINEL_2026"
    kpis: dict[str, Any] = {}
    compliance_events: list[dict[str, Any]] = []
    attendance_logs: list[dict[str, Any]] = []
    cyber_events: list[dict[str, Any]] = []


class DetectAudioPayload(_PydanticBaseModel):  # type: ignore[misc]
    audio_base64: str
    source_id: str = "mic_default"
    camera_id: str = ""
    zone_name: str = "General"
    gain_db: float = 0.0
    save_evidence: bool = True


class SoundSourcePayload(_PydanticBaseModel):  # type: ignore[misc]
    source_id: str
    name: str
    source_type: str = "usb_mic"
    linked_camera_id: str = ""
    zone_name: str = "General"
    sample_rate: int = 16000
    gain_db: float = 0.0
    enabled: bool = True


class SoundVocabPayload(_PydanticBaseModel):  # type: ignore[misc]
    prompts: list[str] = []
    add_prompt: str = ""


class CustomSoundEnrollPayload(_PydanticBaseModel):  # type: ignore[misc]
    label: str
    samples_base64: list[str]
    domain: str = "commercial_industrial_ops"
    severity: str = "WARNING"


class VoiceprintEnrollPayload(_PydanticBaseModel):  # type: ignore[misc]
    member_code: str
    full_name: str
    samples_base64: list[str]
    role: str = "Student"
    department: str = "General"


class WebRtcOfferPayload(_PydanticBaseModel):  # type: ignore[misc]
    sdp: str
    sdp_type: str = "offer"
    camera_id: str = "cam_1"


class HomographyPayload(_PydanticBaseModel):  # type: ignore[misc]
    camera_id: str
    image_pts: list[list[float]]
    world_pts: list[list[float]]


class RoiZoneSyncPayload(_PydanticBaseModel):  # type: ignore[misc]
    camera_id: str
    zones: list[dict[str, Any]] = []


class AutoAnnotatePayload(_PydanticBaseModel):  # type: ignore[misc]
    image_base64: str
    label: str = "object"


class MlForecastPayload(_PydanticBaseModel):  # type: ignore[misc]
    series: list[float]
    horizon: int = 7
    feature_matrix: list[list[float]] = []
    current_row: list[float] = []
    feature_names: list[str] = []


class LockEvidencePayload(_PydanticBaseModel):  # type: ignore[misc]
    filename: str
    sha256: str = ""
    reason: str = "CRITICAL evidence locked"


class BulkCameraItemPayload(_PydanticBaseModel):  # type: ignore[misc]
    camera_id: str
    source: str
    name: str = ""
    source_kind: str = "ip_cctv"
    sub_stream_url: str = ""
    auto_start: bool = True


class BulkConnectPayload(_PydanticBaseModel):  # type: ignore[misc]
    cameras: list[BulkCameraItemPayload] = []


class OnvifDiscoverPayload(_PydanticBaseModel):  # type: ignore[misc]
    cidr: str = ""
    multicast: bool = True
    timeout_sec: float = 1.6
    include_adb: bool = True


class WallBatchActionPayload(_PydanticBaseModel):  # type: ignore[misc]
    action: str  # pause_all | resume_all | reconnect_offline | stop_offline | stop_all


class DetectorModePayload(_PydanticBaseModel):  # type: ignore[misc]
    mode: str = "auto"  # auto | manual
    model: str = "yolo26l.pt"
    overlays: dict[str, bool] | None = None


class MobilePushCameraWorker:
    """In-memory live stream worker fed by zero-app browser phones at /cam-join or /stream/mobile."""

    def __init__(self, camera_id: str, name: str = "Mobile Phone", source_kind: str = "phone_web") -> None:
        self.camera_id = camera_id
        self.name = name or camera_id
        self.source = f"mobile-web://{name}"
        self.source_kind = source_kind or "phone_web"
        self.sub_stream_url = ""
        self.health = "ONLINE"
        self.fps = 0.0
        self.motion_score = 0.0
        self.tier = "MOTION_PRIORITY"
        self.paused = False
        self.latest_jpeg: bytes = b""
        self.latest_sub_jpeg: bytes = b""
        self._lock = threading.Lock()
        self._last_ts = time.time()

    def pause(self) -> None:
        self.paused = True
        self.health = "PAUSED"

    def resume(self) -> None:
        self.paused = False
        self.health = "ONLINE"

    def stop(self) -> None:
        self.health = "OFFLINE"

    def update_jpeg(self, jpeg: bytes, sub_jpeg: bytes = b"") -> None:
        now = time.time()
        dt = max(0.05, now - self._last_ts)
        self._last_ts = now
        self.fps = round(min(30.0, 1.0 / dt), 1)
        self.health = "PAUSED" if self.paused else "ONLINE"
        with self._lock:
            self.latest_jpeg = jpeg
            if sub_jpeg:
                self.latest_sub_jpeg = sub_jpeg


def _load_taxonomy_file() -> dict[str, Any]:
    tax_path = HERE.parent / "config" / "institutions_taxonomy.json"
    if tax_path.is_file():
        try:
            return json.loads(tax_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"version": "2.0.0", "sectors": {}}


def _load_categories_file() -> dict[str, Any]:
    cat_path = HERE / "categories.json"
    if cat_path.is_file():
        try:
            return json.loads(cat_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"category_colors": {}, "categories": {}, "workplace_roles": []}


def _classify_universal_label(label: str, categories_data: dict[str, Any]) -> str:
    low = label.lower()
    for cat_id, info in (categories_data.get("categories") or {}).items():
        for items in (info.get("groups") or {}).values():
            for item in items:
                if low == item.lower() or item.lower() in low:
                    if cat_id == "animals":
                        return "animal"
                    if cat_id == "products":
                        return "product"
                    if cat_id == "hardware_tech":
                        return "hardware_tech"
                    if cat_id == "vehicles_tools":
                        if any(v in low for v in ("car", "truck", "bus", "motor", "bike", "bicycle", "van", "rickshaw", "scooter")):
                            return "vehicle"
                        return "tool"
    if low in ("person", "face"):
        return "person"
    return categorize_label(low) if categorize_label(low) != "everyday" else "product"


def _decode_b64_bytes(raw_b64: str) -> bytes:
    cleaned = raw_b64.split(",", 1)[1] if "," in raw_b64 else raw_b64
    return base64.b64decode(cleaned.strip(), validate=False)


def build_app(model_name: str):
    from fastapi import FastAPI, Header, HTTPException  # type: ignore
    from fastapi.responses import FileResponse, JSONResponse, StreamingResponse  # type: ignore

    app = FastAPI(title="Vigil Sentinel Pro — Vision Bridge Server", version="3.0.0")

    @app.exception_handler(Exception)
    async def _global_json_error_handler(_request: Any, exc: Exception):
        print(f"[BRIDGE ERROR] Unhandled exception: {type(exc).__name__}: {exc}")
        return JSONResponse(
            status_code=500,
            content={"ok": False, "error": f"{type(exc).__name__}: {exc}", "code": "internal_vision_error"},
        )
    service_secret = os.environ.get("VISION_SERVICE_SECRET", os.environ.get("BRIDGE_KEY", "")).strip()
    next_url = os.environ.get("NEXT_APP_URL", "http://127.0.0.1:3000").rstrip("/")

    state: dict[str, Any] = {
        "flags": {
            "age_gender_estimation": True,
        },
        "vision_settings": {
            "auto_enhance_low_quality": True,
            "enable_4k_tiling": True,
            "similarity_threshold": 0.72,
            "conf_threshold": 0.28,
            "nms_threshold": 0.45,
            "precision_mode": "balanced",
            "weather_mode": "auto",
            "weather_strength": 1.0,
            "range_priority": "all_ranges",
            "enable_tta": False,
            "margin_gap": 0.04,
            "enable_stabilizer": True,
        },
        "categories": _load_categories_file(),
        "taxonomy": _load_taxonomy_file(),
    }
    engine = UnifiedYolo26Engine(model_name=model_name)
    ensemble = MultiYoloEnsembleManager(primary_engine=engine)
    realism = SevenLayerRealismFilter(consensus_n=3, consensus_m=5)
    compliance = LiveComplianceEngine(realism)
    attendance = FaceAttendanceEngine(emit_interval_sec=60.0)
    gallery = UniversalGallery(workspace_dir=str(HERE.parent / "world_sentinel_outputs"))
    reid_tracker = CrossCameraReIDTracker(db_path=gallery.db_path)
    omni_queue = OmniAsyncJobQueue(db_path=gallery.db_path, gallery=gallery, max_workers=2)
    sound_engine = OmniSoundEngine(workspace_dir=HERE.parent / "world_sentinel_outputs")
    storage_mgr = StorageLifecycleManager(workspace_dir=HERE.parent / "world_sentinel_outputs", max_quota_gb=50.0)
    json_logger = StructuredJsonLogger(HERE.parent / "logs" / "vision.jsonl")
    sound_ws_clients: set[Any] = set()
    telemetry_ws_clients: set[Any] = set()
    roi_zones_store: dict[str, list[dict[str, Any]]] = {}
    used_nonces: dict[str, float] = {}
    smoother = TemporalIdentitySmoother(window=8, iou_match=0.35, alpha=0.65, lock_votes=3)
    stabilizer = FrameStabilizer(max_shift_px=24.0)
    prev_frames: dict[str, Any] = {}
    stream_guard = StreamAntiSpoofGuard()
    ttc_predictor = TrajectoryTTCPredictor()
    mass_scheduler = MassStreamScheduler(max_feeds=100, batch_size=8)
    structure_analyzer = StructureAnalyzer(gallery._face_engine, pose_model_path="yolo26n-pose.pt")
    self_learner = SelfLearningEngine(HERE.parent / "world_sentinel_outputs")
    event_capturer = EventCaptureManager(HERE.parent / "world_sentinel_outputs")
    video_recorder = DualTierVideoRecorder(HERE.parent / "world_sentinel_outputs")
    autopilot_last_burst: dict[str, float] = {}
    autopilot_events: collections.deque[dict[str, Any]] = collections.deque(maxlen=40)
    workers: dict[str, Any] = {}
    state["detector_mode"] = {
        "mode": "auto",
        "locked_model": engine.model_name,
        "resolved_model": engine.model_name,
        "hardware_profile": "gpu" if str(getattr(engine, "device", "cpu")) != "cpu" else "cpu",
        "reason": "Auto Smart Detect active",
    }

    def _resolve_auto_detector() -> dict[str, Any]:
        hw = mass_scheduler.guardrail()
        active_feeds = len(workers)
        if hw["guardrail_mode"] == "EMERGENCY_SHED" or hw["cpu_pct"] >= 85 or active_feeds >= 8:
            resolved = "yolo26n.pt"
            reason = f"Auto selected YOLO26n (CPU {hw['cpu_pct']}%, {active_feeds} feeds)"
        elif hw["guardrail_mode"] == "ECO_THROTTLE" or hw["cpu_pct"] >= 68:
            resolved = "yolo11n.pt"
            reason = f"Auto balanced YOLOv11n (CPU {hw['cpu_pct']}%)"
        elif state["flags"].get("realism_pose_binding", False) and state["flags"].get("ppe_safety_engine", False):
            resolved = "yolo26l.pt"
            reason = "Auto selected YOLO26 Flagship (optimal headroom)"
        else:
            resolved = "yolo26l.pt"
            reason = "Auto selected YOLO26 Flagship"
        state["detector_mode"].update({
            "resolved_model": resolved,
            "hardware_profile": "gpu" if str(getattr(engine, "device", "cpu")) != "cpu" else "cpu",
            "reason": reason,
        })
        return hw

    def hot_swap_vision_model(weights_path: str) -> None:
        if state["flags"].get("ai_own_model_priority", True) and os.path.isfile(weights_path):
            engine.model_name = weights_path
            engine._load()

    ai_factory = CustomAIFactory(
        workspace_dir=str(HERE.parent / "world_sentinel_outputs"),
        next_api_base=next_url,
        service_secret=service_secret,
        on_vision_ready=hot_swap_vision_model,
    )

    watcher = AutoTrainerWatcher(
        watch_dir=str(HERE.parent / "world_sentinel_outputs" / "auto_ingest"),
        next_url=next_url,
        service_secret=service_secret,
        flags_getter=lambda: state["flags"],
    )
    watcher.start()

    def check_secret(
        x_service_secret: str | None,
        x_vigil_timestamp: str | None = None,
        x_vigil_nonce: str | None = None,
        x_vigil_signature: str | None = None,
        method: str = "POST",
        path: str = "",
    ) -> None:
        import hmac
        import hashlib

        accepted_secrets = {
            s
            for s in (
                service_secret,
                os.environ.get("VISION_SERVICE_SECRET", "").strip(),
                os.environ.get("BRIDGE_KEY", "").strip(),
            )
            if s
        }
        if not accepted_secrets:
            return
        # Preferred: HMAC-SHA256 timestamped anti-replay signature (±30s window + nonce cache)
        if x_vigil_timestamp and x_vigil_nonce and x_vigil_signature:
            try:
                ts = float(x_vigil_timestamp)
            except ValueError:
                raise HTTPException(status_code=401, detail="Invalid X-Vigil-Timestamp")
            now = time.time()
            if abs(now - ts) > 30.0:
                raise HTTPException(status_code=401, detail="Stale HMAC timestamp (replay window expired)")
            # Prune expired nonces
            expired = [n for n, exp in used_nonces.items() if now > exp]
            for n in expired:
                used_nonces.pop(n, None)
            if x_vigil_nonce in used_nonces:
                raise HTTPException(status_code=401, detail="Replay nonce rejected")
            canonical = f"{x_vigil_timestamp}.{x_vigil_nonce}.{method.upper()}.{path}".encode("utf-8")
            sig_in = x_vigil_signature.strip().lower()
            if any(
                hmac.compare_digest(hmac.new(sec.encode("utf-8"), canonical, hashlib.sha256).hexdigest(), sig_in)
                for sec in accepted_secrets
            ):
                used_nonces[x_vigil_nonce] = now + 60.0
                return
            raise HTTPException(status_code=401, detail="Invalid HMAC signature")

        # Backward-compatible shared secret fallback
        provided_sec = (x_service_secret or "").strip()
        if not any(hmac.compare_digest(sec, provided_sec) for sec in accepted_secrets):
            raise HTTPException(status_code=401, detail="Invalid X-Service-Secret")

    @app.get("/health")
    async def health():
        ginfo = gallery.engine_info()
        return {
            "ok": True,
            "loaded": engine.loaded,
            "model": engine.model_name,
            "available_free_models": FREE_POWERFUL_VISION_MODELS,
            "backend": engine.backend,
            "device": engine.device,
            "classes_count": len(engine.classes),
            "hard_negatives_count": len(realism.hard_negatives),
            "face_gallery_count": len(gallery.list_entities()),
            "face_engine": ginfo.get("face_engine"),
            "face_engine_ready": ginfo.get("face_engine_ready", False),
            "face_embedding_dim": ginfo.get("face_embedding_dim", 0),
            "face_load_error": ginfo.get("face_load_error"),
            "structure": structure_analyzer.status(),
            "catalog_count": len(self_learner.active_class_names()),
            "cameras": {cid: {"health": w.health, "fps": w.fps} for cid, w in workers.items()},
            "scores": compliance.compute_scores(),
            "load_error": engine.load_error,
        }

    @app.post("/sync-config")
    async def sync_config(payload: SyncConfigPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        if payload.flags:
            state["flags"].update(payload.flags)
        if payload.classes:
            engine.set_classes(payload.classes)
        if payload.face_embeddings:
            attendance.update_gallery(payload.face_embeddings)
        if payload.hard_negatives:
            realism.update_hard_negatives(payload.hard_negatives)
        if payload.aiKeys:
            for k, v in payload.aiKeys.items():
                if v:
                    os.environ[str(k)] = str(v)
        model_switch_queued = False
        if payload.active_model:
            candidate = payload.active_model.strip()
            is_safe_local = (
                "/" not in candidate
                and "\\" not in candidate
                and ".." not in candidate
                and candidate.endswith((".pt", ".onnx"))
                and os.path.isfile(candidate)
            )
            if candidate in FREE_POWERFUL_VISION_MODELS or is_safe_local:
                if candidate != engine.model_name:
                    model_switch_queued = True
                    threading.Thread(
                        target=engine.reload_model,
                        args=(candidate,),
                        daemon=True,
                        name=f"reload-model-{candidate}",
                    ).start()
        return {
            "ok": True,
            "flags_synced": len(state["flags"]),
            "classes_synced": len(engine.classes),
            "hard_negatives_synced": len(realism.hard_negatives),
            "ai_keys_synced": len(payload.aiKeys),
            "active_model": payload.active_model.strip() if model_switch_queued and payload.active_model else engine.model_name,
            "model_switch_queued": model_switch_queued,
        }

    @app.post("/train-model")
    async def train_model(payload: TrainModelPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        if payload.modelKind == "vision_yolo26":
            uploads_dir = str(HERE.parent / "world_sentinel_outputs" / "uploads")
            return ai_factory.start_vision_training(
                job_id=payload.jobId,
                model_key=payload.modelKey,
                base_model=payload.baseModel,
                samples=payload.samples,
                uploads_dir=uploads_dir,
                epochs=payload.epochs,
                export_onnx=bool(state["flags"].get("ai_factory_onnx_export", True)),
            )
        if payload.modelKind == "llm_ollama_gguf":
            return ai_factory.start_own_llm_build(
                job_id=payload.jobId,
                model_key=payload.modelKey,
                base_model=payload.baseModel,
                knowledge_chunks=payload.knowledgeChunks,
                system_persona=payload.systemPersona,
                use_unsloth_qlora=payload.useUnslothQlora,
            )
        if payload.modelKind == "sound_classifier":
            return ai_factory.start_sound_classifier_training(
                job_id=payload.jobId,
                model_key=payload.modelKey,
                base_model=payload.baseModel,
                samples=payload.samples,
                epochs=payload.epochs,
            )
        raise HTTPException(status_code=400, detail="Unsupported modelKind")

    @app.post("/detect")
    async def detect(payload: DetectPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        t0 = time.perf_counter()
        try:
            img_bytes = _decode_b64_bytes(payload.image_base64)
            if not img_bytes:
                raise ValueError("empty image payload")
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid base64 image payload.")

        def _run() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            arr = np.frombuffer(img_bytes, dtype=np.uint8)
            raw_frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            frame = validate_and_normalize_bgr_frame(raw_frame)
            if frame is None:
                return {"ok": False, "detections": [], "error": "Invalid image"}
            h, w = frame.shape[:2]
            raw_dets = engine.predict_frame_sync(frame, conf=payload.conf, classes=payload.classes)
            filtered, filter_stats = realism.filter_detections_with_stats(
                raw_dets, frame, w, h, payload.camera_name, state["flags"], single_shot=True
            )
            clamped_filtered: list[Detection] = []
            for fd in filtered:
                fx1, fy1, fx2, fy2 = fd.box
                cx1 = max(0.0, min(float(w), float(fx1)))
                cy1 = max(0.0, min(float(h), float(fy1)))
                cx2 = max(0.0, min(float(w), float(fx2)))
                cy2 = max(0.0, min(float(h), float(fy2)))
                if cx2 > cx1 and cy2 > cy1:
                    fd.box = [round(cx1, 1), round(cy1, 1), round(cx2, 1), round(cy2, 1)]
                    clamped_filtered.append(fd)
            filtered = clamped_filtered
            filter_stats["passed_count"] = len(filtered)
            filter_stats["dropped_count"] = max(0, int(filter_stats.get("raw_count", 0)) - len(filtered))
            comp = compliance.evaluate_frame(filtered, frame, payload.camera_name, state["flags"])

            # Real multi-person InsightFace recognition + calibrated TTA demographics (smoothed per camera)
            demo_on = bool(state["flags"].get("age_gender_estimation", True))
            import re as _re

            cam_key = (payload.camera_key or _re.sub(r"[^a-zA-Z0-9_-]", "_", payload.camera_name or "live_cam"))[:48] or "live_cam"
            face_rec = gallery.recognize_frame(
                frame,
                multiscale=False,
                include_crops=False,
                include_demographics=demo_on,
                camera_key=cam_key,
            )
            faces_out = face_rec.get("faces", []) if face_rec.get("ok") else []
            watch_hits = gallery.match_watch_targets(frame)
            watch_count = len(gallery.list_watch_targets())

            def _box_center_inside(inner: list[float], outer: list[float]) -> bool:
                cx = (inner[0] + inner[2]) / 2.0
                cy = (inner[1] + inner[3]) / 2.0
                return outer[0] - 12 <= cx <= outer[2] + 12 and outer[1] - 12 <= cy <= outer[3] + 12

            dets_out = []
            for d in filtered:
                matched_face = None
                if d.label.lower() == "person":
                    for f in faces_out:
                        if _box_center_inside(f["box"], d.box):
                            matched_face = f
                            break
                dets_out.append({
                    "label": d.label,
                    "confidence": d.confidence,
                    "box": d.box,
                    "category": "face" if (matched_face and matched_face["status"] == "Identified") else d.category,
                    "layers": d.passed_layers,
                    "vlm_summary": d.vlm_summary,
                    "entity_id": matched_face["entity_id"] if matched_face else None,
                    "matched_name": matched_face["name"] if (matched_face and matched_face["status"] == "Identified") else None,
                    "match_pct": matched_face["match_pct"] if matched_face else None,
                    "demographics": matched_face.get("demographics") if matched_face else None,
                })

            video_recorder.push_frame(cam_key, frame)
            completed_clip = video_recorder.feed_active_session(cam_key, frame)
            flushed_clips = video_recorder.flush_stale_sessions(stale_after_sec=4.0)
            finalized_clips = ([completed_clip] if completed_clip else []) + flushed_clips

            # Fail-safe Autopilot Burst Photo (ALWAYS FIRST) + Resilient Partial-Safe Video Session
            auto_cap_info: dict[str, Any] = {"triggered": False}
            if payload.auto_capture:
                viol_events = [e for e in (comp.get("events") or []) if not e.get("isCompliant", True)]
                unknown_faces = [f for f in faces_out if f.get("status") != "Identified"]
                known_faces = [f for f in faces_out if f.get("status") == "Identified"]

                trig_type = ""
                trig_severity = "INFO"
                trig_reason = ""
                trig_action_tag = ""
                trig_face = faces_out[0] if faces_out else None
                trig_conf = 0.0
                cooldown_sec = 2.0

                if viol_events:
                    top_ev = max(viol_events, key=lambda e: 2 if e.get("severity") == "CRITICAL" else 1)
                    trig_type = "possible_violation"
                    trig_severity = str(top_ev.get("severity") or "HIGH")
                    trig_action_tag = str(top_ev.get("actionTag") or top_ev.get("hazardType") or top_ev.get("ruleCode") or "rule_violation")
                    trig_reason = f"Possible Violation — Needs Review: {trig_action_tag.replace('_', ' ')}"
                    trig_conf = float(top_ev.get("confidence") or 0.75)
                elif watch_hits:
                    top_wh = watch_hits[0]
                    trig_type = "possible_violation"
                    trig_severity = "CRITICAL"
                    trig_action_tag = "watchlist_hit"
                    trig_reason = f"Watchlist Target Found: {top_wh.get('label')} ({top_wh.get('match_pct')}%)"
                    trig_conf = float(top_wh.get("similarity") or 0.8)
                elif unknown_faces:
                    trig_type = "unknown_person"
                    trig_severity = "WARNING"
                    trig_action_tag = "unknown_person"
                    trig_reason = f"Unknown person detected ({len(unknown_faces)} face(s))"
                    trig_face = unknown_faces[0]
                    trig_conf = float(unknown_faces[0].get("det_score") or 0.7)
                elif known_faces:
                    trig_type = "normal"
                    trig_severity = "INFO"
                    trig_action_tag = "attendance_arrival"
                    trig_reason = f"Attendance arrival: {known_faces[0].get('name')} ({known_faces[0].get('entity_id')})"
                    trig_face = known_faces[0]
                    trig_conf = float(known_faces[0].get("similarity") or 0.8)
                    cooldown_sec = 15.0

                now_ts = time.time()
                ev_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now_ts))
                last_ts = autopilot_last_burst.get(f"{cam_key}:{trig_type}", 0.0)
                if trig_type and (now_ts - last_ts >= cooldown_sec):
                    autopilot_last_burst[f"{cam_key}:{trig_type}"] = now_ts
                    p_box = next((d.box for d in filtered if d.label.lower() == "person"), None)
                    f_box = trig_face["box"] if trig_face else None
                    pname = str(trig_face.get("name") or "Unknown") if trig_face else "Unknown"
                    pid = str(trig_face.get("entity_id") or "UNKNOWN") if trig_face else "UNKNOWN"
                    cap = event_capturer.capture_7_shots(
                        frame=frame,
                        event_type=trig_type,
                        camera_name=payload.camera_name,
                        location=cam_key,
                        person_name=pname,
                        person_id=pid,
                        confidence=trig_conf,
                        person_box=p_box,
                        face_box=f_box,
                        action_tag=trig_action_tag,
                        timestamp=ev_iso,
                    )
                    if cap.get("ok"):
                        uid = str(cap.get("event_uid") or "")
                        sess_info = video_recorder.start_event_session(
                            camera_key=cam_key,
                            event_uid=uid,
                            reason=trig_reason,
                            trigger_frame=frame,
                            fps=4.0,
                            target_post_sec=15.0,
                            action_tag=trig_action_tag,
                            markers=[{"action_tag": trig_action_tag, "timestamp": ev_iso, "reason": trig_reason, "severity": trig_severity, "confidence": round(trig_conf, 3)}],
                        )
                        clip_status = str(sess_info.get("clip_status") or "recording_in_progress")
                        clip_url = ""
                        clip_dur = 0.0
                        fallback_reason = ""
                        if completed_clip and completed_clip.get("ok"):
                            clip_status = str(completed_clip.get("clip_status") or "complete")
                            clip_url = str(completed_clip.get("play_url") or "")
                            clip_dur = float(completed_clip.get("duration_sec") or 0.0)
                        shots = cap.get("shots") or {}
                        auto_cap_info = {
                            "triggered": True,
                            "event_uid": uid,
                            "event_type": trig_type,
                            "action_tag": trig_action_tag,
                            "timestamp": ev_iso,
                            "severity": trig_severity,
                            "reason": trig_reason,
                            "camera_name": payload.camera_name,
                            "location": cam_key,
                            "person_name": pname,
                            "person_id": pid,
                            "confidence": round(trig_conf, 4),
                            "original_sha256": cap.get("original_sha256") or "",
                            "shots": shots,
                            "photo_url": shots.get("02_annotated.jpg") or shots.get("01_full_frame.jpg") or "",
                            "clip_status": clip_status,
                            "clip_url": clip_url,
                            "clip_duration_sec": clip_dur,
                            "fallback_reason": fallback_reason,
                            "created_at": cap.get("created_at") or ev_iso,
                        }
                        autopilot_events.appendleft(auto_cap_info)

            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            if filter_stats["raw_count"] > 0 or len(faces_out) > 0:
                print(
                    f"[DETECT] cam={payload.camera_name} raw={filter_stats['raw_count']} "
                    f"passed={filter_stats['passed_count']} faces={len(faces_out)} ms={elapsed_ms}"
                )

            return {
                "ok": engine.loaded or bool(face_rec.get("engine_ready")),
                "model": engine.model_name,
                "device": engine.device,
                "face_engine": face_rec.get("engine"),
                "face_engine_ready": face_rec.get("engine_ready", False),
                "inference_ms": elapsed_ms,
                "frame_size": {"width": int(w), "height": int(h)},
                "filter_stats": filter_stats,
                "detections": dets_out,
                "faces": faces_out,
                "watch_hits": watch_hits,
                "watch_targets_count": watch_count,
                "compliance": comp["scores"],
                "events": comp["events"],
                "auto_capture": auto_cap_info,
                "finalized_clips": finalized_clips,
            }

        loop = asyncio.get_running_loop()
        res = await loop.run_in_executor(engine.executor, _run)
        if res.get("error") == "Invalid image":
            return JSONResponse(status_code=400, content=to_json_safe(res))
        return to_json_safe(res)

    @app.post("/ingest-universal")
    async def ingest_universal(payload: UniversalPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        data = base64.b64decode(payload.content_base64)
        return ingest_universal_file(payload.filename, data, payload.label, payload.display_name)

    @app.post("/parse-roster")
    async def parse_roster(payload: RosterPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        data = base64.b64decode(payload.content_base64)
        members = parse_roster_file(payload.filename, data)
        return {"ok": True, "count": len(members), "members": members}

    def _safe_upload_path(raw_path: str) -> Path:
        uploads_root = (HERE.parent / "world_sentinel_outputs" / "uploads").resolve()
        uploads_root.mkdir(parents=True, exist_ok=True)
        resolved = Path(raw_path).resolve()
        if not str(resolved).startswith(str(uploads_root) + os.sep):
            raise HTTPException(status_code=403, detail=f"Path must reside inside {uploads_root}")
        if not resolved.is_file():
            raise HTTPException(status_code=404, detail=f"File not found: {resolved.name}")
        return resolved

    @app.post("/parse-roster-path")
    async def parse_roster_path(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        fpath = _safe_upload_path(str(body.get("file_path") or ""))
        members = parse_roster_file(fpath.name, fpath.read_bytes())
        return {"ok": True, "count": len(members), "members": members}

    @app.post("/omni/ingest-path")
    async def omni_ingest_path(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        fpath = _safe_upload_path(str(body.get("file_path") or ""))
        res = ingest_omni_file(
            filename=fpath.name,
            data=fpath.read_bytes(),
            label=str(body.get("label") or ""),
            display_name=str(body.get("display_name") or ""),
            category=str(body.get("category") or "custom"),
            gallery=gallery,
            auto_enroll=bool(body.get("auto_enroll", False)),
        )
        if res.get("discovered_classes"):
            engine.set_classes(list(dict.fromkeys(engine.classes + res["discovered_classes"])))
        return res

    @app.post("/gallery/import-zip-path")
    async def import_gallery_zip_path(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        fpath = _safe_upload_path(str(body.get("file_path") or ""))
        res = gallery.import_zip_path(
            fpath,
            default_category=str(body.get("default_category") or "person"),
            default_role=str(body.get("default_role") or "Student"),
        )
        return res

    @app.post("/gallery/enroll-path")
    async def enroll_gallery_path(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        fpath = _safe_upload_path(str(body.get("file_path") or ""))
        ent = gallery.upsert_entity(
            entity_id=str(body.get("entity_id") or fpath.stem),
            full_name=str(body.get("full_name") or fpath.stem),
            category=str(body.get("category") or "person"),
            role_or_subcategory=str(body.get("role_or_subcategory") or "Student"),
            department_or_branch=str(body.get("department_or_branch") or "Uploaded"),
            image_bytes_list=[(fpath.read_bytes(), fpath.name, "front", "neutral", "uploaded")],
        )
        return {"ok": True, "entity": ent}

    @app.post("/gallery/reindex-datasets")
    async def reindex_datasets(body: dict[str, Any] = {}, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        force = bool(body.get("force", True)) if isinstance(body, dict) else True
        roots = [
            HERE.parent / "dataset",
            HERE.parent / "world_sentinel_outputs" / "datasets",
            HERE.parent / "world_sentinel_outputs" / "gallery_refs",
        ]
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, lambda: gallery.sync_dataset_directories(roots, force_reindex=force))

    @app.post("/gallery/recognize-test")
    async def recognize_test(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        sample = str(body.get("sample") or "").strip().upper()
        threshold = body.get("threshold")
        multiscale = bool(body.get("multiscale", True))

        if sample == "IMG_0472":
            sample_path = HERE.parent / "world_sentinel_outputs" / "datasets" / "IMG_0472_Group_Detection" / "IMG_0472_original.jpg"
            if not sample_path.is_file():
                raise HTTPException(status_code=404, detail="IMG_0472_original.jpg sample not found on disk.")
            raw_bytes = sample_path.read_bytes()
        else:
            b64 = str(body.get("image_base64") or "")
            if not b64:
                raise HTTPException(status_code=400, detail="Provide image_base64 or sample='IMG_0472'.")
            raw_bytes = _decode_b64_bytes(b64)

        def _run_rec() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is None:
                return {"ok": False, "error": "Could not decode image."}

            res = gallery.recognize_frame(
                frame,
                threshold=float(threshold) if threshold is not None else None,
                multiscale=multiscale,
                include_crops=True,
            )
            annotated = frame.copy()
            for f in res.get("faces", []):
                x1, y1, x2, y2 = [int(round(v)) for v in f["box"]]
                ok_id = f["status"] == "Identified"
                color = (16, 185, 129) if ok_id else (245, 158, 11)
                cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 3)
                tag = f"{f['name']} ({f['entity_id']}) {f['match_pct']}%" if ok_id else f"Unknown {f['match_pct']}%"
                (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
                ty = max(th + 8, y1 - 8)
                cv2.rectangle(annotated, (x1, ty - th - 6), (x1 + tw + 10, ty + 4), color, -1)
                cv2.putText(annotated, tag, (x1 + 5, ty - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (15, 23, 42), 2)

            max_dim = max(annotated.shape[0], annotated.shape[1])
            if max_dim > 1600:
                sc = 1600.0 / max_dim
                annotated = cv2.resize(annotated, (int(annotated.shape[1] * sc), int(annotated.shape[0] * sc)))
            ok_j, jbuf = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 86])
            res["annotated_base64"] = "data:image/jpeg;base64," + base64.b64encode(jbuf.tobytes()).decode("ascii") if ok_j else ""
            if sample == "IMG_0472":
                gt_path = HERE.parent / "world_sentinel_outputs" / "datasets" / "IMG_0472_Group_Detection" / "detections.json"
                if gt_path.is_file():
                    res["ground_truth"] = json.loads(gt_path.read_text(encoding="utf-8"))
            return res

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_rec)

    @app.post("/scan/photo")
    async def scan_photo(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        """Unified camera-free scan: InsightFace 512-D + YOLO26/Open-Vocab + PPE compliance + target watchlist."""
        check_secret(x_service_secret)
        t0 = time.perf_counter()
        sample = str(body.get("sample") or "").strip().upper()
        preset = str(body.get("preset") or "universal").strip().lower()
        if preset not in ("fast", "custom", "universal"):
            preset = "universal"
        conf = float(body.get("conf") if body.get("conf") is not None else 0.28)
        extra_classes_raw = body.get("extra_classes") or []
        extra_classes = [str(c).strip() for c in extra_classes_raw if str(c).strip()] if isinstance(extra_classes_raw, list) else []

        if sample == "IMG_0472":
            sample_path = HERE.parent / "world_sentinel_outputs" / "datasets" / "IMG_0472_Group_Detection" / "IMG_0472_original.jpg"
            if not sample_path.is_file():
                raise HTTPException(status_code=404, detail="IMG_0472_original.jpg sample not found on disk.")
            raw_bytes = sample_path.read_bytes()
        else:
            b64 = str(body.get("image_base64") or "")
            if not b64:
                raise HTTPException(status_code=400, detail="Provide image_base64 or sample='IMG_0472'.")
            raw_bytes = _decode_b64_bytes(b64)

        def _run_scan() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is None:
                return {"ok": False, "error": "Could not decode image."}
            h, w = frame.shape[:2]

            # 1. Face recognition + demographics with crops for side-by-side comparison
            demo_on = bool(state["flags"].get("age_gender_estimation", True))
            face_rec = gallery.recognize_frame(frame, multiscale=(preset != "fast"), include_crops=True, include_demographics=demo_on)
            faces_out = face_rec.get("faces", []) if face_rec.get("ok") else []

            # 2. Unified object & PPE detection
            merged_classes = list(self_learner.active_class_names() or DEFAULT_CLASSES)
            if preset == "universal":
                for ppe_c in ("person", "hard hat", "helmet", "high-vis vest", "safety vest", "face mask", "safety gloves", "safety glasses", "mobile phone", "laptop", "bag", "backpack", "bottle", "book", "chair", "table", "fire extinguisher"):
                    if ppe_c not in merged_classes:
                        merged_classes.append(ppe_c)
            for ec in extra_classes:
                if ec.lower() not in [c.lower() for c in merged_classes]:
                    merged_classes.append(ec)

            raw_dets = engine.predict_frame_sync(frame, conf=conf, classes=merged_classes)
            filtered = realism.filter_detections(raw_dets, frame, w, h, "Photo Scan", state["flags"], single_shot=True)
            comp = compliance.evaluate_frame(filtered, frame, "Photo Scan", state["flags"])

            # 3. Active watchlist target matching
            watch_hits = gallery.match_watch_targets(frame)

            dets_out = [
                {
                    "label": d.label,
                    "confidence": round(float(d.confidence), 4),
                    "confidence_pct": round(float(d.confidence) * 100.0, 1),
                    "box": [round(float(v), 1) for v in d.box],
                    "category": d.category,
                }
                for d in filtered
            ]

            ppe_labels = ("hat", "helmet", "vest", "mask", "glove", "goggle", "glass", "boot", "harness")
            ppe_items_found = [d for d in dets_out if any(k in d["label"].lower() for k in ppe_labels)]
            persons_count = sum(1 for d in dets_out if d["label"].lower() == "person")
            ev_list = comp.get("events", []) or []
            violation_events = [
                {
                    "rule": e.get("rule_name") or e.get("title") or e.get("type") or "PPE check",
                    "status": "Possible violation — needs review",
                    "confidence_pct": round(float(e.get("confidence", 0.0)) * 100.0, 1),
                    "detail": e.get("detail") or e.get("message") or "",
                }
                for e in ev_list
                if isinstance(e, dict)
            ]

            # 4. Draw crisp annotated image
            annotated = frame.copy()
            for d in dets_out:
                x1, y1, x2, y2 = [int(round(v)) for v in d["box"]]
                is_ppe = any(k in d["label"].lower() for k in ppe_labels)
                color = (16, 185, 129) if is_ppe else (233, 165, 14)  # BGR: green for PPE, sky for object
                cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2)
                tag = f"{d['label']} {d['confidence_pct']}%"
                (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
                ty = max(th + 6, y1 - 4)
                cv2.rectangle(annotated, (x1, ty - th - 4), (x1 + tw + 8, ty + 2), color, -1)
                cv2.putText(annotated, tag, (x1 + 4, ty - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (15, 23, 42), 1)

            for f in faces_out:
                x1, y1, x2, y2 = [int(round(v)) for v in f["box"]]
                ok_id = f["status"] == "Identified"
                color = (129, 185, 16) if ok_id else (11, 158, 245)  # BGR: emerald / amber
                cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 3)
                demo = f.get("demographics") or {}
                demo_short = f" - {demo.get('label')}" if demo.get("enabled") and demo.get("label") else ""
                tag = (f"{f['name']} ({f['entity_id']}) {f['match_pct']}%" if ok_id else f"Unknown {f['match_pct']}%") + demo_short
                (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 2)
                ty = max(th + 8, y1 - 8)
                cv2.rectangle(annotated, (x1, ty - th - 6), (x1 + tw + 10, ty + 4), color, -1)
                cv2.putText(annotated, tag, (x1 + 5, ty - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (15, 23, 42), 2)

            max_dim = max(annotated.shape[0], annotated.shape[1])
            if max_dim > 1600:
                sc = 1600.0 / max_dim
                annotated = cv2.resize(annotated, (int(annotated.shape[1] * sc), int(annotated.shape[0] * sc)))
            ok_j, jbuf = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 86])
            ann_b64 = "data:image/jpeg;base64," + base64.b64encode(jbuf.tobytes()).decode("ascii") if ok_j else ""

            return {
                "ok": engine.loaded or bool(face_rec.get("engine_ready")),
                "preset": preset,
                "model": engine.model_name,
                "backend": engine.backend,
                "device": engine.device,
                "face_engine": face_rec.get("engine"),
                "face_engine_ready": bool(face_rec.get("engine_ready")),
                "inference_ms": round((time.perf_counter() - t0) * 1000, 1),
                "image_size": {"width": w, "height": h},
                "annotated_base64": ann_b64,
                "faces_detected": len(faces_out),
                "faces_identified": sum(1 for f in faces_out if f["status"] == "Identified"),
                "faces": faces_out,
                "detections": dets_out,
                "watch_hits": watch_hits,
                "ppe_summary": {
                    "scores": comp.get("scores", {}),
                    "persons_count": max(persons_count, len(faces_out)),
                    "ppe_items_found": ppe_items_found,
                    "events": violation_events,
                },
            }

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_scan)

    @app.post("/scan/pdf-cv")
    async def scan_pdf_cv(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        """Extracts structured text fields, PPE rule lines, and embedded portrait faces from a PDF/CV."""
        check_secret(x_service_secret)
        b64 = str(body.get("content_base64") or "")
        filename = str(body.get("filename") or "document.pdf").strip() or "document.pdf"
        if not b64:
            raise HTTPException(status_code=400, detail="Provide content_base64 for PDF/CV extraction.")
        raw = _decode_b64_bytes(b64)
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, lambda: extract_pdf_cv(raw, filename, gallery))

    @app.post("/gallery/watch-target")
    async def add_watch_target_ep(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        label = str(body.get("label") or "").strip() or "Watched Person"
        notes = str(body.get("notes") or "").strip()
        b64 = str(body.get("image_base64") or "")
        if not b64:
            raise HTTPException(status_code=400, detail="Provide image_base64 for the target photo.")
        raw = _decode_b64_bytes(b64)
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, lambda: gallery.add_watch_target(label, raw, notes))

    @app.get("/gallery/watch-targets")
    async def list_watch_targets_ep():
        return {"ok": True, "targets": gallery.list_watch_targets()}

    @app.delete("/gallery/watch-targets/{target_id}")
    async def delete_watch_target_ep(target_id: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "deleted": gallery.delete_watch_target(target_id)}

    @app.post("/analyze/structure")
    async def analyze_structure_route(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        sample = str(body.get("sample") or "").strip().upper()
        if sample == "IMG_0472":
            sp = HERE.parent / "world_sentinel_outputs" / "datasets" / "IMG_0472_Group_Detection" / "IMG_0472_original.jpg"
            raw = sp.read_bytes() if sp.is_file() else b""
        else:
            raw = _decode_b64_bytes(str(body.get("image_base64") or ""))
        if not raw:
            raise HTTPException(status_code=400, detail="Provide image_base64 or sample='IMG_0472'.")
        age_gender_on = bool(body.get("age_gender_enabled", state["flags"].get("age_gender_estimation", True)))
        attr_thresh = float(body.get("attr_conf_threshold", 55.0))
        cam_key = str(body.get("camera_key") or "default")

        def _run_struct() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            frame = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                return {"ok": False, "error": "Could not decode image."}
            video_recorder.push_frame(cam_key, frame)
            res = structure_analyzer.analyze_frame(
                frame,
                camera_key=cam_key,
                age_gender_enabled=age_gender_on,
                attr_conf_threshold=attr_thresh,
                include_mesh=bool(body.get("include_mesh", True)),
                include_pose=bool(body.get("include_pose", True)),
            )
            # Attach face identity only for consented enrolled people
            rec = gallery.recognize_frame(frame, multiscale=False, include_crops=False)
            rec_faces = rec.get("faces", []) if rec.get("ok") else []
            for sf in res.get("faces", []):
                sb = sf["box"]
                scx, scy = (sb[0] + sb[2]) / 2.0, (sb[1] + sb[3]) / 2.0
                matched = next(
                    (rf for rf in rec_faces if rf["box"][0] - 16 <= scx <= rf["box"][2] + 16 and rf["box"][1] - 16 <= scy <= rf["box"][3] + 16),
                    None,
                )
                sf["entity_id"] = matched["entity_id"] if matched else "UNKNOWN"
                sf["name"] = matched["name"] if (matched and matched["status"] == "Identified") else "Unknown"
                sf["match_pct"] = matched["match_pct"] if matched else 0.0
                sf["status"] = matched["status"] if matched else "Unknown"
            return res

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_struct)

    @app.get("/catalog")
    async def catalog_list():
        return {"ok": True, "items": self_learner.list_catalog(), "active_count": len(self_learner.active_class_names())}

    @app.post("/catalog")
    async def catalog_upsert(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        res = self_learner.upsert_catalog_item(
            str(body.get("name") or ""),
            category=str(body.get("category") or "custom"),
            enabled=bool(body.get("enabled", True)),
        )
        if res.get("ok"):
            engine.set_classes(res["active_classes"])
        return res

    @app.patch("/catalog/{name}")
    async def catalog_rename(name: str, body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        en = body.get("enabled")
        res = self_learner.rename_catalog_item(name, str(body.get("new_name") or name), enabled=bool(en) if en is not None else None)
        if res.get("ok"):
            engine.set_classes(res["active_classes"])
        return res

    @app.delete("/catalog/{name}")
    async def catalog_delete(name: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        res = self_learner.delete_catalog_item(name)
        engine.set_classes(res["active_classes"])
        return res

    @app.get("/models")
    async def models_list():
        return {"ok": True, "active_model": engine.model_name, "models": registry_list_models(engine.model_name)}

    @app.post("/models/install")
    async def models_install(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        mid = str(body.get("model_id") or "").strip()
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, lambda: registry_install_model(mid))

    @app.post("/models/switch")
    async def models_switch(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        mid = str(body.get("model_id") or "").strip()
        if not mid.endswith(".pt"):
            return {"ok": False, "error": f"Model '{mid}' is not a switchable primary Ultralytics .pt detector."}
        engine.reload_model(mid)
        if "world" in mid.lower():
            engine.set_classes(self_learner.active_class_names())
        return {"ok": engine.loaded, "active_model": engine.model_name, "load_error": engine.load_error}

    @app.get("/learning/inbox")
    async def learning_inbox_list(status: str = "all"):
        return self_learner.list_inbox(status=status)

    @app.post("/learning/add-unknown")
    async def learning_add_unknown(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(str(body.get("image_base64") or ""))
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        crop = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        if crop is None:
            raise HTTPException(status_code=400, detail="Invalid crop image.")
        return self_learner.add_unknown_crop(crop, str(body.get("raw_label") or "unknown object"), float(body.get("confidence") or 0.3), str(body.get("camera_name") or "Live Camera"))

    @app.post("/learning/inbox/{item_id}/action")
    async def learning_inbox_action(item_id: int, body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        res = self_learner.act_inbox_item(item_id, str(body.get("action") or "approve"), str(body.get("name") or ""))
        if res.get("ok") and res.get("active_classes"):
            engine.set_classes(res["active_classes"])
        return res

    @app.post("/learning/train")
    async def learning_train(body: dict[str, Any] = {}, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        notes = str(body.get("notes") or "") if isinstance(body, dict) else ""
        return self_learner.run_training_snapshot(notes=notes)

    @app.post("/learning/rollback")
    async def learning_rollback(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        res = self_learner.rollback_run(str(body.get("run_uid") or ""))
        if res.get("ok"):
            engine.set_classes(res["active_classes"])
        return res

    @app.post("/learning/nightly")
    async def learning_nightly(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return self_learner.set_nightly(bool(body.get("enabled", False)))

    @app.post("/events/capture-7")
    async def events_capture_7(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(str(body.get("image_base64") or ""))
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        frame = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise HTTPException(status_code=400, detail="Could not decode frame.")
        return event_capturer.capture_7_shots(
            frame=frame,
            event_type=str(body.get("event_type") or "normal"),
            camera_name=str(body.get("camera_name") or "Live Camera"),
            location=str(body.get("location") or ""),
            person_name=str(body.get("person_name") or "Unknown"),
            person_id=str(body.get("person_id") or "UNKNOWN"),
            confidence=float(body.get("confidence") or 0.0),
            person_box=body.get("person_box"),
            face_box=body.get("face_box"),
        )

    @app.get("/events/captures")
    async def events_captures_list(event_type: str = "all", limit: int = 40):
        return {"ok": True, "events": event_capturer.list_captures(event_type=event_type, limit=limit)}

    @app.get("/events/captures/{uid}/{filename}")
    async def events_captures_shot(uid: str, filename: str):
        p = event_capturer.get_shot_path(uid, filename)
        if not p:
            raise HTTPException(status_code=404, detail="Shot not found.")
        return FileResponse(str(p), media_type="image/jpeg")

    @app.delete("/events/captures/{uid}")
    async def events_captures_delete_one(uid: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "deleted": event_capturer.delete_capture(uid), "event_uid": uid}

    @app.delete("/events/captures")
    async def events_captures_clear_all(x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "removed": event_capturer.clear_all_captures()}

    @app.get("/recorder/status")
    async def recorder_status():
        return video_recorder.status()

    @app.post("/recorder/config")
    async def recorder_config(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return video_recorder.set_config(str(body.get("camera_key") or "default"), body)

    @app.post("/recorder/trigger-clip")
    async def recorder_trigger(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return video_recorder.save_event_clip(
            str(body.get("camera_key") or "default"),
            frames=[],
            fps=float(body.get("fps") or 5.0),
            markers=body.get("markers") or [],
            quality=str(body.get("quality") or "high"),
        )

    @app.get("/recorder/clips")
    async def recorder_clips():
        return {"ok": True, "clips": video_recorder.list_clips()}

    @app.post("/recorder/flush-partial")
    async def recorder_flush_partial(body: dict[str, Any] = {}, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        cam_key = str((body or {}).get("camera_key") or "").strip()
        reason_note = str((body or {}).get("reason") or "stream_interrupted_or_stopped").strip()
        if cam_key:
            clip = video_recorder.finalize_session(cam_key, partial=True, reason_note=reason_note)
            return {"ok": True, "clips": [clip] if clip else []}
        return {"ok": True, "clips": video_recorder.flush_all_partial()}

    @app.get("/events/recent-autopilot")
    async def events_recent_autopilot():
        return {
            "ok": True,
            "events": list(autopilot_events),
            "active_recordings": list(video_recorder._active_sessions.keys()),
        }

    @app.get("/recorder/play/{filename}")
    async def recorder_play(filename: str):
        p = video_recorder.get_clip_path(filename)
        if not p:
            raise HTTPException(status_code=404, detail="Recording not found.")
        return FileResponse(str(p), media_type="video/mp4")

    @app.delete("/recorder/clips/{filename}")
    async def recorder_delete_one(filename: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "deleted": video_recorder.delete_clip(filename), "file_name": filename}

    @app.delete("/recorder/clips")
    async def recorder_clear_all(x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "removed": video_recorder.clear_all_clips()}

    @app.post("/gallery/check-photo-quality")
    async def gallery_check_quality(body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(str(body.get("image_base64") or ""))
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
        return gallery.check_photo_quality(img)

    @app.post("/gallery/consent/{entity_id}")
    async def gallery_set_consent(entity_id: str, body: dict[str, Any], x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return gallery.set_consent(entity_id, bool(body.get("consent_given", False)))

    @app.get("/cameras")
    async def list_cameras():
        return {
            "ok": True,
            "cameras": [
                {
                    "camera_id": cid,
                    "name": getattr(w, "name", cid),
                    "source": str(w.source),
                    "source_kind": getattr(w, "source_kind", "ip_cctv"),
                    "sub_stream_url": getattr(w, "sub_stream_url", ""),
                    "health": w.health,
                    "fps": w.fps,
                    "motion_score": round(float(getattr(w, "motion_score", 0.0) or 0.0), 3),
                    "tier": getattr(w, "tier", "IDLE_BASELINE"),
                    "paused": bool(getattr(w, "paused", False)),
                    "stream_path": f"/stream/{cid}",
                    "sub_stream_path": f"/stream/{cid}?sub_stream=true",
                    "snapshot_path": f"/cameras/snapshot/{cid}",
                }
                for cid, w in list(workers.items())
            ],
        }

    @app.get("/config/detector-mode")
    async def get_detector_mode():
        hw = mass_scheduler.guardrail()
        if state["detector_mode"].get("mode") == "auto":
            hw = _resolve_auto_detector()
        return {"ok": True, **state["detector_mode"], "guardrail": hw}

    @app.post("/config/detector-mode")
    async def set_detector_mode(payload: DetectorModePayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        mode = (payload.mode or "auto").strip().lower()
        if mode not in {"auto", "manual"}:
            raise HTTPException(status_code=400, detail="mode must be 'auto' or 'manual'")
        if mode == "auto":
            state["detector_mode"]["mode"] = "auto"
            hw = _resolve_auto_detector()
            resolved = state["detector_mode"]["resolved_model"]
            ensemble.configure(primary_model=resolved, ensemble_enabled=False, overlays=payload.overlays)
            return {"ok": True, **state["detector_mode"], "guardrail": hw}

        model_key = (payload.model or "yolo26l.pt").strip()
        is_ens = model_key == "ensemble"
        target_weight = "yolo26l.pt" if is_ens else model_key
        state["detector_mode"].update({
            "mode": "manual",
            "locked_model": model_key,
            "resolved_model": target_weight,
            "hardware_profile": "gpu" if str(getattr(engine, "device", "cpu")) != "cpu" else "cpu",
            "reason": f"Locked manually to {model_key}",
        })
        ensemble.configure(primary_model=target_weight, ensemble_enabled=is_ens, overlays=payload.overlays)
        return {"ok": True, **state["detector_mode"], "guardrail": mass_scheduler.guardrail()}

    @app.get("/cameras/scheduler-telemetry")
    async def scheduler_telemetry():
        return {"ok": True, **mass_scheduler.telemetry(workers)}

    @app.post("/cameras/bulk-connect")
    async def bulk_connect_cameras(payload: BulkConnectPayload, x_service_secret: str | None = Header(default=None)):
        import re

        check_secret(x_service_secret)
        t0 = time.perf_counter()
        items = payload.cameras[:150]

        async def _connect_one(item: BulkCameraItemPayload) -> dict[str, Any]:
            cid = item.camera_id.strip()
            src = item.source.strip()
            if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", cid):
                return {"camera_id": cid, "ok": False, "error": "Invalid camera_id"}
            old = workers.pop(cid, None)
            if old:
                old.stop()
            kind = (item.source_kind or "ip_cctv").strip().lower()
            try:
                if kind == "media" or src.startswith("virtual://") or os.path.isfile(src):
                    w = VirtualMediaCameraWorker(
                        cid,
                        src,
                        name=item.name or cid,
                        source_kind=kind,
                        sub_stream_url=item.sub_stream_url,
                    )
                    workers[cid] = w
                elif kind in {"phone_web", "screen"} or src.startswith("mobile-web://") or src.startswith("screen://"):
                    w = MobilePushCameraWorker(cid, name=item.name or cid, source_kind=kind)
                    workers[cid] = w
                else:
                    w = RingBufferCameraWorker(
                        cid,
                        src,
                        engine,
                        compliance,
                        lambda: state["flags"],
                        source_kind=kind,
                        sub_stream_url=item.sub_stream_url,
                        name=item.name or cid,
                        video_recorder=video_recorder,
                    )
                    workers[cid] = w
                    if item.auto_start:
                        w.start()
                return {
                    "camera_id": cid,
                    "ok": True,
                    "health": w.health,
                    "source_kind": kind,
                    "stream_path": f"/stream/{cid}",
                    "snapshot_path": f"/cameras/snapshot/{cid}",
                }
            except Exception as exc:
                return {"camera_id": cid, "ok": False, "error": str(exc)[:140]}

        results = await asyncio.gather(*[_connect_one(it) for it in items])
        started = sum(1 for r in results if r.get("ok"))
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return {
            "ok": True,
            "total": len(items),
            "started": started,
            "failed": len(items) - started,
            "elapsed_ms": elapsed_ms,
            "results": results,
            "telemetry": mass_scheduler.telemetry(workers),
        }

    @app.post("/cameras/discover-onvif")
    async def discover_onvif_ep(payload: OnvifDiscoverPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        discovered: list[dict[str, Any]] = []
        loop = asyncio.get_running_loop()
        if payload.multicast:
            mcast = await loop.run_in_executor(None, lambda: ws_discovery_multicast(payload.timeout_sec))
            discovered.extend(mcast)
        if payload.cidr.strip():
            scanned = await cidr_subnet_netscan(payload.cidr.strip())
            seen_ips = {d["ip"] for d in discovered}
            for item in scanned:
                if item["ip"] not in seen_ips:
                    discovered.append(item)
                    seen_ips.add(item["ip"])
        adb_info = await loop.run_in_executor(None, discover_adb_usb_phones) if payload.include_adb else {"adb_available": False, "devices": []}
        return {
            "ok": True,
            "count": len(discovered),
            "cameras": discovered,
            "adb": adb_info,
        }

    @app.post("/cameras/wall-action")
    async def wall_batch_action(payload: WallBatchActionPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        act = payload.action.strip().lower()
        affected = 0
        if act == "pause_all":
            for w in list(workers.values()):
                w.pause()
                affected += 1
        elif act == "resume_all":
            for w in list(workers.values()):
                w.resume()
                affected += 1
        elif act == "reconnect_offline":
            for cid, w in list(workers.items()):
                if getattr(w, "health", "") in {"OFFLINE", "RECONNECTING"}:
                    if hasattr(w, "resume"):
                        w.resume()
                    affected += 1
        elif act == "stop_offline":
            for cid in list(workers.keys()):
                w = workers.get(cid)
                if w and getattr(w, "health", "") == "OFFLINE":
                    workers.pop(cid, None)
                    w.stop()
                    affected += 1
        elif act == "stop_all":
            for cid in list(workers.keys()):
                w = workers.pop(cid, None)
                if w:
                    w.stop()
                    affected += 1
        else:
            raise HTTPException(status_code=400, detail=f"Unsupported wall action: {act}")
        return {"ok": True, "action": act, "affected": affected, "telemetry": mass_scheduler.telemetry(workers)}

    @app.get("/cameras/snapshot/{camera_id}")
    async def camera_snapshot(camera_id: str, sub_stream: bool = False):
        from fastapi.responses import Response  # type: ignore

        worker = workers.get(camera_id)
        if not worker:
            raise HTTPException(status_code=404, detail="Camera not active on bridge")
        with worker._lock:
            jpg = getattr(worker, "latest_sub_jpeg", b"") if sub_stream else b""
            if not jpg:
                jpg = worker.latest_jpeg
        if not jpg and hasattr(worker, "_status_jpeg"):
            jpg = worker._status_jpeg(f"Waiting for {camera_id}...")
        if not jpg:
            raise HTTPException(status_code=204, detail="No frame ready yet")
        return Response(content=jpg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.websocket("/ws/wall")
    async def ws_multicam_wall(ws: WebSocket):
        await ws.accept()
        subscribed: list[str] = []
        try:
            init_task = asyncio.create_task(ws.receive_json())
            try:
                msg = await asyncio.wait_for(init_task, timeout=1.2)
                if isinstance(msg, dict) and isinstance(msg.get("camera_ids"), list):
                    subscribed = [str(x) for x in msg["camera_ids"][:100]]
            except asyncio.TimeoutError:
                subscribed = list(workers.keys())[:36]

            while True:
                hw = mass_scheduler.guardrail()
                ids = subscribed if subscribed else list(workers.keys())[:36]
                tiles = []
                for cid in ids:
                    w = workers.get(cid)
                    if not w:
                        continue
                    with w._lock:
                        jpg = getattr(w, "latest_sub_jpeg", b"") or w.latest_jpeg
                    tiles.append({
                        "camera_id": cid,
                        "health": getattr(w, "health", "OFFLINE"),
                        "fps": float(getattr(w, "fps", 0.0) or 0.0),
                        "source_kind": getattr(w, "source_kind", "ip_cctv"),
                        "tier": getattr(w, "tier", "IDLE_BASELINE"),
                        "jpeg_b64": base64.b64encode(jpg).decode("ascii") if jpg else "",
                    })
                await ws.send_json({
                    "ok": True,
                    "guardrail": hw,
                    "tiles": tiles,
                    "ts": time.time(),
                })
                await asyncio.sleep(max(0.25, 1.0 / max(1, int(hw["recommended_tile_fps"]))))
        except Exception:
            try:
                await ws.close()
            except Exception:
                pass

    @app.get("/cameras/discover-local")
    async def discover_local_cameras():
        found: list[dict[str, Any]] = []
        try:
            import cv2  # type: ignore

            for idx in range(5):
                cap = cv2.VideoCapture(idx)
                if cap.isOpened():
                    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
                    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
                    found.append({"index": idx, "width": w, "height": h, "label": f"Local Camera #{idx}"})
                cap.release()
        except Exception:
            pass
        return {"ok": True, "cameras": found}

    @app.post("/cameras/pause")
    async def pause_camera(payload: CameraStopPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        w = workers.get(payload.camera_id.strip())
        if not w:
            raise HTTPException(status_code=404, detail="Camera worker not found")
        w.pause()
        return {"ok": True, "camera_id": payload.camera_id, "paused": True, "health": w.health}

    @app.post("/cameras/resume")
    async def resume_camera(payload: CameraStopPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        w = workers.get(payload.camera_id.strip())
        if not w:
            raise HTTPException(status_code=404, detail="Camera worker not found")
        w.resume()
        return {"ok": True, "camera_id": payload.camera_id, "paused": False, "health": w.health}

    @app.post("/cameras/push-frame/{camera_id}")
    async def push_mobile_frame(camera_id: str, payload: MobilePushPayload, x_service_secret: str | None = Header(default=None)):
        import re

        check_secret(x_service_secret)
        cid = camera_id.strip()
        if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", cid):
            raise HTTPException(status_code=400, detail="Invalid camera_id")

        worker = workers.get(cid)
        if not isinstance(worker, MobilePushCameraWorker):
            if worker:
                worker.stop()
            worker = MobilePushCameraWorker(cid, payload.name)
            workers[cid] = worker

        if worker.paused:
            return {"ok": True, "camera_id": cid, "paused": True, "detections": 0}

        try:
            img_bytes = _decode_b64_bytes(payload.image_base64)
            if not img_bytes:
                raise ValueError("empty image payload")
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid base64 image payload.")

        def _process_mobile() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            try:
                arr = np.frombuffer(img_bytes, dtype=np.uint8)
                raw_frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                frame = validate_and_normalize_bgr_frame(raw_frame)
                if frame is None:
                    return {"ok": False, "error": "Invalid image", "detections": 0}

                vs = state["vision_settings"]
                prev_f = prev_frames.get(cid)
                work_frame = frame
                if vs.get("enable_stabilizer", True):
                    work_frame, _ = stabilizer.stabilize(cid, work_frame)

                weather_info = classify_weather_condition(work_frame, prev_frame=prev_f)
                work_frame, applied_weather = restore_all_weather(
                    work_frame,
                    weather_info=weather_info,
                    mode=str(vs.get("weather_mode", "auto")),
                    strength=float(vs.get("weather_strength", 1.0)),
                    prev_frame=prev_f,
                )
                prev_frames[cid] = frame.copy()

                qinfo = assess_image_quality(work_frame)
                if vs.get("auto_enhance_low_quality", True) and qinfo["needs_enhancement"] and not applied_weather.get("restored"):
                    work_frame, _ = enhance_low_quality(work_frame, qinfo, fast_mode=True)

                base_conf = float(vs.get("conf_threshold", 0.28))
                eff_conf = min(base_conf, float(applied_weather.get("suggested_conf", base_conf)))
                raw_dets, zone_meta = run_three_zone_detection(
                    work_frame,
                    lambda img, c: [
                        {"label": d.label, "confidence": d.confidence, "box": d.box, "source": "yolo26"}
                        for d in engine.predict_frame_sync(img, conf=c)
                    ],
                    conf=eff_conf,
                    iou_thr=float(vs.get("nms_threshold", 0.50)),
                    range_priority=str(vs.get("range_priority", "all_ranges")),
                    precision_mode=str(vs.get("precision_mode", "balanced")),
                    enable_tta=bool(vs.get("enable_tta", False)),
                    weather_condition=str(applied_weather.get("condition", "Clear")),
                )

                anns: list[dict[str, Any]] = []
                sim_th = float(vs.get("similarity_threshold", 0.72))
                margin_gap = float(vs.get("margin_gap", 0.04))
                h_f, w_f = work_frame.shape[:2]
                for d in raw_dets:
                    lbl = str(d.get("label", "object"))
                    box = [float(v) for v in (d.get("box") or [0, 0, 0, 0])]
                    cat_key = _classify_universal_label(lbl, state["categories"])
                    eid = "UNKNOWN"
                    disp = lbl
                    role = cat_key
                    ref_img = ""
                    ambiguous = False
                    if lbl.lower() in ("person", "face"):
                        x1, y1, x2, y2 = [max(0, int(v)) for v in box]
                        crop = work_frame[min(y1, h_f - 1) : min(y2, h_f), min(x1, w_f - 1) : min(x2, w_f)]
                        liveness = check_face_liveness(crop) if lbl.lower() == "face" else {"is_live": True, "liveness_score": 1.0}
                        if not liveness.get("is_live", True):
                            cat_key = "unknown"
                            disp = f"SPOOF BLOCKED ({liveness.get('spoof_reason')})"
                        else:
                            match = gallery.match_crop(crop, threshold=sim_th, margin_gap=margin_gap)
                            if match:
                                ambiguous = bool(match.get("ambiguous", False))
                                eid = match["entity_id"]
                                disp = match["full_name"]
                                role = match["role_or_subcategory"] or "Person"
                                ref_img = match.get("ref_url", "")
                                if ambiguous:
                                    cat_key = "unknown"
                                else:
                                    gallery.log_detection(payload.name, "mobile_web", "person", eid, disp, role, match["similarity"], "mobile_push", qinfo["quality_badge"], "", ref_img)
                                    reid_tracker.record_sighting(eid, disp, payload.name, "Mobile Stream", match["similarity"])
                                    sound_engine.fusion.record_visual_event(cid, payload.name, [lbl, "face"], person_code=eid)
                            elif lbl.lower() == "face":
                                cat_key = "unknown"
                                disp = "Unknown"
                    else:
                        sound_engine.fusion.record_visual_event(cid, payload.name, [lbl])
                    dconf_val = float(d.get("confidence", 0.0))
                    if 0.25 <= dconf_val <= 0.45:
                        gallery.enqueue_uncertain_sample(payload.name, lbl, dconf_val, box)
                    anns.append({
                        "box": box,
                        "label": lbl,
                        "name": disp,
                        "entity_id": eid,
                        "category_key": cat_key,
                        "role_or_subcategory": role,
                        "confidence": float(d.get("confidence", 0.0)),
                        "ambiguous": ambiguous,
                        "visibility_tag": d.get("visibility_tag", "Clear"),
                        "visibility_badge": d.get("visibility_badge", ""),
                        "range_zone": d.get("range_zone", "mid_range"),
                        "ref_image": ref_img,
                    })

                smoothed = smoother.update(cid, anns)
                annotated = draw_scaled_annotations(work_frame, smoothed, f"{applied_weather.get('condition', 'Clear')} | {qinfo['quality_badge']}")
                ok, jpg = cv2.imencode(".jpg", annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 78])
                sub_jpg = b""
                try:
                    sub = cv2.resize(annotated, (320, 180), interpolation=cv2.INTER_AREA)
                    ok_s, sbuf = cv2.imencode(".jpg", sub, [int(cv2.IMWRITE_JPEG_QUALITY), 58])
                    if ok_s:
                        sub_jpg = sbuf.tobytes()
                except Exception:
                    sub_jpg = b""
                if ok:
                    worker.update_jpeg(jpg.tobytes(), sub_jpg)
                return {
                    "ok": True,
                    "camera_id": cid,
                    "detections": len(smoothed),
                    "quality_badge": qinfo["quality_badge"],
                    "weather": applied_weather,
                    "zone_meta": zone_meta,
                }
            except Exception as exc:
                print(f"[MOBILE PUSH ERROR] {cid}: {type(exc).__name__}: {exc}")
                return {"ok": False, "camera_id": cid, "error": f"{type(exc).__name__}: {exc}", "detections": 0}

        loop = asyncio.get_running_loop()
        res = await loop.run_in_executor(engine.executor, _process_mobile)
        if res.get("error") == "Invalid image":
            return JSONResponse(status_code=400, content=to_json_safe(res))
        return to_json_safe(res)

    @app.get("/categories")
    async def get_categories():
        return {"ok": True, **state["categories"], "active_classes": engine.classes}

    @app.post("/vocabulary")
    async def update_vocabulary(payload: VocabularyPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        merged = list(engine.classes)
        if payload.classes:
            merged = list(payload.classes)
        if payload.add_class.strip():
            for tok in payload.add_class.split(","):
                c = tok.strip().lower()
                if c and c not in merged:
                    merged.append(c)
        active = engine.set_classes(merged)
        return {"ok": True, "active_classes": active, "count": len(active)}

    @app.get("/ensemble/status")
    async def ensemble_status():
        return ensemble.status()

    @app.post("/ensemble/config")
    async def ensemble_config(payload: EnsembleConfigPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return ensemble.configure(
            primary_model=payload.primary_model,
            ensemble_enabled=payload.ensemble_enabled,
            complementary_models=payload.complementary_models,
            weights=payload.weights,
            overlays=payload.overlays,
        )

    @app.post("/ensemble/detect")
    async def ensemble_detect(payload: EnsembleDetectPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw_bytes = _decode_b64_bytes(payload.image_base64)

        def _run_ens() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is None:
                return {"ok": False, "error": "Invalid image"}

            vs = state["vision_settings"]
            do_enh = vs.get("auto_enhance_low_quality", True) if payload.auto_enhance is None else payload.auto_enhance
            weather_info = classify_weather_condition(frame)
            work, applied_weather = restore_all_weather(
                frame,
                weather_info=weather_info,
                mode=str(vs.get("weather_mode", "auto")),
                strength=float(vs.get("weather_strength", 1.0)),
            )
            base_conf = float(payload.conf if payload.conf is not None else vs.get("conf_threshold", 0.28))
            conf = min(base_conf, float(applied_weather.get("suggested_conf", base_conf)))
            qinfo = assess_image_quality(work)
            if do_enh and qinfo["needs_enhancement"] and not applied_weather.get("restored"):
                work = enhance_low_quality(work, qinfo, fast_mode=True)[0]

            t0 = time.perf_counter()
            eres = ensemble.predict(
                work,
                conf=conf,
                iou_thr=float(vs.get("nms_threshold", 0.50)),
                enable_tta=bool(vs.get("enable_tta", False)) or str(vs.get("precision_mode", "balanced")) == "ultra_accurate",
            )
            sim_th = float(vs.get("similarity_threshold", 0.72))
            margin_gap = float(vs.get("margin_gap", 0.04))
            h_f, w_f = work.shape[:2]

            anns: list[dict[str, Any]] = []
            for d in eres["detections"]:
                cat_key = _classify_universal_label(d["label"], state["categories"])
                eid = "UNKNOWN"
                disp = d["label"]
                role = cat_key
                ref_url = ""
                ambiguous = False
                if d["label"].lower() in ("person", "face"):
                    x1, y1, x2, y2 = [max(0, int(v)) for v in d["box"]]
                    crop = work[min(y1, h_f - 1) : min(y2, h_f), min(x1, w_f - 1) : min(x2, w_f)]
                    match = gallery.match_crop(crop, threshold=sim_th, margin_gap=margin_gap)
                    if match:
                        ambiguous = bool(match.get("ambiguous", False))
                        eid = match["entity_id"]
                        disp = match["full_name"]
                        role = match["role_or_subcategory"] or "Person"
                        ref_url = match.get("ref_url", "")
                        if ambiguous:
                            cat_key = "unknown"
                vtag, vbadge = classify_visibility_badge(d, eres["detections"], w_f, h_f)
                anns.append({
                    "box": d["box"],
                    "label": d["label"],
                    "name": disp,
                    "entity_id": eid,
                    "category_key": cat_key,
                    "role_or_subcategory": role,
                    "confidence": d["confidence"],
                    "model_used": d["model_used"],
                    "ambiguous": ambiguous,
                    "visibility_tag": vtag,
                    "visibility_badge": vbadge,
                    "ref_image": ref_url,
                })

            out_img = ensemble.draw_task_overlays(work, eres["masks"], eres["skeletons"], eres["obb_polys"], eres["top_classes"])
            out_img = draw_scaled_annotations(out_img, anns, f"{applied_weather.get('condition', 'Clear')} | {qinfo['quality_badge']}")
            _, buf = cv2.imencode(".jpg", out_img, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
            return {
                "ok": True,
                "inference_ms": round((time.perf_counter() - t0) * 1000, 1),
                "models_invoked": eres["models_invoked"],
                "quality": qinfo,
                "weather": applied_weather,
                "top_classes": eres["top_classes"],
                "detections": anns,
                "annotated_base64": "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii"),
            }

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_ens)

    @app.get("/settings/vision")
    async def get_vision_settings():
        return {"ok": True, **state["vision_settings"], **gallery.engine_info()}

    @app.post("/settings/vision")
    async def set_vision_settings(payload: VisionSettingsPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        vs = state["vision_settings"]
        for field in (
            "auto_enhance_low_quality",
            "enable_4k_tiling",
            "similarity_threshold",
            "conf_threshold",
            "nms_threshold",
            "precision_mode",
            "weather_mode",
            "weather_strength",
            "range_priority",
            "enable_tta",
            "margin_gap",
            "enable_stabilizer",
        ):
            val = getattr(payload, field)
            if val is not None:
                vs[field] = val
        return {"ok": True, **vs}

    @app.get("/gallery/ref/{entity_id}/{filename}")
    async def get_gallery_ref(entity_id: str, filename: str):
        safe_dir = (gallery.refs_dir / Path(entity_id).name).resolve()
        target = (safe_dir / Path(filename).name).resolve()
        if not str(target).startswith(str(gallery.refs_dir.resolve())) or not target.is_file():
            print(f"[GALLERY REF 404] Missing reference image: {entity_id}/{filename}")
            raise HTTPException(status_code=404, detail=f"Reference image not found: {entity_id}/{filename}")
        return FileResponse(str(target))

    @app.get("/gallery/indexed-files")
    async def get_indexed_files(search: str = ""):
        return {"ok": True, "files": gallery.list_indexed_files(search=search)}

    @app.get("/gallery/logs")
    async def get_gallery_logs(camera: str = "", category: str = "", search: str = "", date: str = "", limit: int = 120):
        return {"ok": True, "logs": gallery.list_logs(camera=camera, category=category, search=search, date=date, limit=limit)}

    @app.get("/gallery/export/{fmt}")
    async def export_gallery_logs(fmt: str, camera: str = "", category: str = "", search: str = "", date: str = ""):
        from fastapi.responses import Response  # type: ignore

        content, mime, fname = gallery.export_logs(fmt, camera=camera, category=category, search=search, date=date)
        return Response(
            content=content,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    @app.post("/gallery/import-zip")
    async def import_gallery_zip(payload: ImportZipPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        zbytes = _decode_b64_bytes(payload.content_base64)
        res = gallery.import_zip_dataset(zbytes, default_category=payload.default_category, default_role=payload.default_role)
        return res

    @app.post("/gallery/detect-crops")
    async def detect_crops_4k(payload: DetectCropsPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw_bytes = _decode_b64_bytes(payload.image_base64)

        def _run_4k() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is None:
                return {"ok": False, "error": "Invalid image"}

            vs = state["vision_settings"]
            do_enhance = vs.get("auto_enhance_low_quality", True) if payload.auto_enhance is None else payload.auto_enhance
            do_tile = vs.get("enable_4k_tiling", True) if payload.enable_tiling is None else payload.enable_tiling
            conf = float(payload.conf if payload.conf is not None else vs.get("conf_threshold", 0.25))
            nms_th = float(vs.get("nms_threshold", 0.45))
            sim_th = float(vs.get("similarity_threshold", 0.72))
            margin_gap = float(vs.get("margin_gap", 0.04))
            prec_mode = str(vs.get("precision_mode", "balanced"))
            range_pri = str(vs.get("range_priority", "all_ranges"))
            do_tta = bool(vs.get("enable_tta", False))

            weather_info = classify_weather_condition(frame)
            work_frame, applied_weather = restore_all_weather(
                frame,
                weather_info=weather_info,
                mode=str(vs.get("weather_mode", "auto")),
                strength=float(vs.get("weather_strength", 1.0)),
            )
            applied: list[str] = list(applied_weather.get("applied_filters") or [])
            qinfo = assess_image_quality(work_frame)
            if do_enhance and qinfo["needs_enhancement"]:
                work_frame, qsteps = enhance_low_quality(work_frame, qinfo, fast_mode=False)
                applied.extend(qsteps)

            def _predict_tile(tile_img: Any, tile_conf: float) -> list[dict[str, Any]]:
                out: list[dict[str, Any]] = []
                for d in engine.predict_frame_sync(tile_img, conf=tile_conf):
                    out.append({"label": d.label, "confidence": d.confidence, "box": d.box, "source": "yolo26"})
                # Also run dedicated face detector so small/side faces are cropped cleanly
                for fb in gallery.detect_face_boxes(tile_img):
                    out.append({"label": "face", "confidence": 0.88, "box": fb, "source": "face_detector"})
                return out

            eff_conf = min(conf, float(applied_weather.get("suggested_conf", conf)))
            merged, zone_meta = run_three_zone_detection(
                work_frame,
                _predict_tile,
                conf=eff_conf,
                iou_thr=nms_th,
                range_priority=range_pri if do_tile else "mid_range",
                precision_mode=prec_mode,
                enable_tta=do_tta,
                weather_condition=str(applied_weather.get("condition", "Clear")),
            )
            tiles_scanned = int(zone_meta.get("tiles", 0))

            h_w, w_w = work_frame.shape[:2]
            results_out: list[dict[str, Any]] = []
            for idx, m in enumerate(merged[:40]):
                x1, y1, x2, y2 = [max(0, int(round(v))) for v in m["box"]]
                x2, y2 = min(w_w, x2), min(h_w, y2)
                if x2 <= x1 + 4 or y2 <= y1 + 4:
                    continue
                crop = work_frame[y1:y2, x1:x2]
                crop_up, upscaled = upscale_small_crop(crop, min_dim=112, trigger_below=60)
                _, cbuf = cv2.imencode(".jpg", crop_up, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
                crop_b64 = "data:image/jpeg;base64," + base64.b64encode(cbuf.tobytes()).decode("ascii")

                cat_key = _classify_universal_label(m["label"], state["categories"])
                eid = "UNKNOWN"
                disp = m["label"]
                role = cat_key
                ref_url = ""
                status_txt = "Detected"
                ambiguous = False

                liveness_info: dict[str, Any] | None = None
                if m["label"].lower() in ("face", "person"):
                    liveness_info = check_face_liveness(crop) if m["label"].lower() == "face" else None
                    if liveness_info and not liveness_info.get("is_live", True):
                        cat_key = "unknown"
                        disp = f"SPOOF ({liveness_info.get('spoof_reason')})"
                        status_txt = "SpoofBlocked"
                    else:
                        match = gallery.match_crop(crop, threshold=sim_th, margin_gap=margin_gap)
                        if match:
                            ambiguous = bool(match.get("ambiguous", False))
                            eid = match["entity_id"]
                            disp = match["full_name"]
                            role = match["role_or_subcategory"] or "Person"
                            ref_url = match.get("ref_url", "")
                            if ambiguous:
                                cat_key = "unknown"
                                status_txt = "Verifying"
                            else:
                                status_txt = "Identified"
                                gallery.log_detection(
                                    payload.camera_name, "upload_4k", "person", eid, disp, role, match["similarity"],
                                    "detect_crops_4k", qinfo["quality_badge"], "", ref_url,
                                )
                                reid_tracker.record_sighting(eid, disp, payload.camera_name, "4K Inspector", match["similarity"])
                        elif m["label"].lower() == "face":
                            cat_key = "unknown"
                            disp = "Unknown"
                            status_txt = "Unknown"

                if 0.25 <= float(m["confidence"]) <= 0.45:
                    gallery.enqueue_uncertain_sample(payload.camera_name, m["label"], float(m["confidence"]), [x1, y1, x2, y2], crop_b64)

                vtag, vbadge = classify_visibility_badge(
                    m,
                    merged,
                    w_w,
                    h_w,
                    upscaled=bool(upscaled or m.get("upscaled", False)),
                )
                results_out.append({
                    "index": idx,
                    "label": m["label"],
                    "name": disp,
                    "entity_id": eid,
                    "category_key": cat_key,
                    "role_or_subcategory": role,
                    "status": status_txt,
                    "ambiguous": ambiguous,
                    "confidence": m["confidence"],
                    "box": [x1, y1, x2, y2],
                    "bbox_norm": [
                        round(x1 / max(1, w_w), 4),
                        round(y1 / max(1, h_w), 4),
                        round(x2 / max(1, w_w), 4),
                        round(y2 / max(1, h_w), 4),
                    ],
                    "upscaled": bool(upscaled or m.get("upscaled", False)),
                    "liveness": liveness_info,
                    "visibility_tag": vtag,
                    "visibility_badge": vbadge,
                    "range_zone": m.get("range_zone", "mid_range"),
                    "ref_image": ref_url,
                    "crop_base64": crop_b64,
                })

            annotated = draw_scaled_annotations(
                work_frame,
                results_out,
                f"{applied_weather.get('condition', 'Clear')} | {qinfo['quality_badge']}",
            )
            # Produce fast web preview JPEG (preserving original resolution metadata)
            preview_img = annotated
            max_p = max(preview_img.shape[0], preview_img.shape[1])
            if max_p > 1920:
                s = 1920.0 / max_p
                preview_img = cv2.resize(preview_img, (int(preview_img.shape[1] * s), int(preview_img.shape[0] * s)))
            _, pbuf = cv2.imencode(".jpg", preview_img, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
            annotated_b64 = "data:image/jpeg;base64," + base64.b64encode(pbuf.tobytes()).decode("ascii")

            return {
                "ok": True,
                "quality": qinfo,
                "weather": applied_weather,
                "zone_meta": zone_meta,
                "enhancements_applied": list(dict.fromkeys(applied)),
                "tiles_scanned": tiles_scanned,
                "total_detected": len(results_out),
                "annotated_base64": annotated_b64,
                "detections": results_out,
            }

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_4k)

    @app.get("/gallery")
    async def list_gallery(search: str = "", category: str = ""):
        entities = gallery.list_entities(search=search, category=category)
        return {"ok": True, "count": len(entities), "entities": entities, **gallery.engine_info()}

    @app.post("/gallery")
    async def create_gallery_entity(payload: GalleryEntityPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        imgs = None
        if payload.image_base64:
            imgs = [(_decode_b64_bytes(payload.image_base64), payload.image_filename, payload.pose, "neutral", "uploaded")]
        ent = gallery.upsert_entity(
            entity_id=payload.entity_id,
            full_name=payload.full_name,
            category=payload.category,
            role_or_subcategory=payload.role_or_subcategory,
            department_or_branch=payload.department_or_branch,
            status=payload.status,
            notes=payload.notes,
            image_bytes_list=imgs,
        )
        return {"ok": True, "entity": ent}

    @app.patch("/gallery/{entity_id}")
    async def update_gallery_entity(entity_id: str, payload: GalleryUpdatePayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        imgs: list[tuple[bytes, str, str, str, str]] = []
        if payload.image_base64:
            try:
                imgs.append((_decode_b64_bytes(payload.image_base64), payload.image_filename, payload.pose, "neutral", "uploaded"))
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid base64 image in image_base64.")
        if payload.images_base64:
            for idx, item in enumerate(payload.images_base64[:12]):
                b64 = str(item.get("image_base64") or "")
                if not b64:
                    continue
                try:
                    raw = _decode_b64_bytes(b64)
                except Exception:
                    raise HTTPException(status_code=400, detail=f"Invalid base64 image at index {idx}.")
                fname = str(item.get("image_filename") or f"pose_{idx + 1}.jpg")
                pose_lbl = str(item.get("pose") or f"angle_{idx + 1}")
                imgs.append((raw, fname, pose_lbl, "neutral", "uploaded"))
        ent = gallery.upsert_entity(
            entity_id=entity_id,
            full_name=payload.full_name or "",
            category=payload.category or "",
            role_or_subcategory=payload.role_or_subcategory or "",
            department_or_branch=payload.department_or_branch or "",
            status=payload.status or "",
            notes=payload.notes or "",
            image_bytes_list=imgs if imgs else None,
        )
        return to_json_safe({"ok": True, "entity": ent, "uploaded_count": len(imgs)})

    @app.delete("/gallery/{entity_id}")
    async def delete_gallery_entity(entity_id: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        deleted = gallery.delete_entity(entity_id)
        return {"ok": True, "deleted": deleted}

    @app.get("/sound-categories")
    async def get_sound_categories():
        return {
            "ok": True,
            **sound_engine.taxonomy,
            "active_clap_prompts": sound_engine.custom_prompts,
            "custom_sound_count": len(sound_engine._custom_labels),
            "voiceprints_count": len(sound_engine.voiceprints.list_voiceprints()),
        }

    @app.get("/sound-sources/discover")
    async def discover_sound_sources():
        return {"ok": True, "microphones": sound_engine.discover_local_microphones()}

    @app.get("/sound-sources")
    async def list_sound_sources():
        return {"ok": True, "sources": sound_engine.list_sources()}

    @app.post("/sound-sources")
    async def upsert_sound_source(payload: SoundSourcePayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "source": sound_engine.upsert_source(payload.model_dump())}

    @app.delete("/sound-sources/{source_id}")
    async def delete_sound_source(source_id: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "deleted": sound_engine.delete_source(source_id)}

    @app.post("/sound/vocabulary")
    async def update_sound_vocabulary(payload: SoundVocabPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        active = sound_engine.set_custom_prompts(prompts=payload.prompts or None, add_prompt=payload.add_prompt)
        return {"ok": True, "active_clap_prompts": active, "count": len(active)}

    @app.post("/sound/enroll-custom")
    async def enroll_custom_sound_ep(payload: CustomSoundEnrollPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raws = [_decode_b64_bytes(b) for b in payload.samples_base64 if b]
        return sound_engine.enroll_custom_sound(payload.label, raws, domain=payload.domain, severity=payload.severity)

    @app.get("/sound/voiceprints")
    async def list_voiceprints_ep():
        return {"ok": True, "voiceprints": sound_engine.voiceprints.list_voiceprints()}

    @app.post("/sound/voiceprints")
    async def enroll_voiceprint_ep(payload: VoiceprintEnrollPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        from omni_sound_engine import decode_audio_bytes

        arrays = []
        sr_used = 16000
        for b in payload.samples_base64:
            if not b:
                continue
            arr, sr = decode_audio_bytes(_decode_b64_bytes(b))
            if arr.size >= 256:
                arrays.append(arr)
                sr_used = sr
        return sound_engine.voiceprints.enroll_voiceprint(
            member_code=payload.member_code,
            full_name=payload.full_name,
            audio_samples=arrays,
            sample_rate=sr_used,
            role=payload.role,
            department=payload.department,
        )

    @app.delete("/sound/voiceprints/{member_code}")
    async def delete_voiceprint_ep(member_code: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "deleted": sound_engine.voiceprints.delete_voiceprint(member_code)}

    @app.get("/sound/evidence/{filename}")
    async def get_sound_evidence(filename: str):
        from fastapi.responses import FileResponse  # type: ignore

        safe = Path(filename).name
        target = (sound_engine.evidence_dir / safe).resolve()
        if not str(target).startswith(str(sound_engine.evidence_dir.resolve())) or not target.is_file():
            raise HTTPException(status_code=404, detail="Audio evidence clip not found")
        return FileResponse(str(target), media_type="audio/wav")

    async def _broadcast_sound(msg: dict[str, Any]) -> None:
        dead = []
        for ws in list(sound_ws_clients):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            sound_ws_clients.discard(ws)

    @app.post("/detect-audio")
    async def detect_audio_ep(payload: DetectAudioPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(payload.audio_base64)
        res = sound_engine.analyze_audio(
            raw,
            source_id=payload.source_id,
            camera_id=payload.camera_id,
            zone_name=payload.zone_name,
            save_evidence=payload.save_evidence,
            gain_db=payload.gain_db,
        )
        if res.get("ok") and sound_ws_clients:
            await _broadcast_sound(res)
        return res

    @app.post("/stream/mobile-audio")
    async def stream_mobile_audio_ep(payload: DetectAudioPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(payload.audio_base64)
        res = sound_engine.analyze_audio(
            raw,
            source_id=payload.source_id or "mobile_mic",
            camera_id=payload.camera_id,
            zone_name=payload.zone_name or "Mobile Mic",
            save_evidence=True,
            gain_db=payload.gain_db,
        )
        if res.get("ok") and sound_ws_clients:
            await _broadcast_sound(res)
        return res

    from fastapi import WebSocket, WebSocketDisconnect  # type: ignore

    @app.websocket("/ws/sound-live")
    async def ws_sound_live(ws: WebSocket):
        await ws.accept()
        sound_ws_clients.add(ws)
        try:
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            sound_ws_clients.discard(ws)
        except Exception:
            sound_ws_clients.discard(ws)

    @app.post("/webrtc/offer")
    async def webrtc_offer(payload: WebRtcOfferPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        try:
            import aiortc  # type: ignore  # noqa: F401

            return {
                "ok": True,
                "mode": "webrtc_aiortc_ready",
                "camera_id": payload.camera_id,
                "ws_fallback_path": f"/ws/stream/{payload.camera_id}",
            }
        except Exception:
            return {
                "ok": True,
                "mode": "ws_binary_fallback",
                "camera_id": payload.camera_id,
                "ws_path": f"/ws/stream/{payload.camera_id}",
                "note": "aiortc not installed — using low-latency WebSocket binary/metadata HUD stream.",
            }

    @app.websocket("/ws/stream/{camera_id}")
    async def ws_stream_camera(ws: WebSocket, camera_id: str):
        await ws.accept()
        try:
            while True:
                w = workers.get(camera_id)
                if w and w.latest_jpeg:
                    await ws.send_json({
                        "camera_id": camera_id,
                        "health": w.health,
                        "fps": w.fps,
                        "zones": roi_zones_store.get(camera_id, []),
                        "jpeg_b64": base64.b64encode(w.latest_jpeg).decode("ascii"),
                    })
                await asyncio.sleep(0.1)
        except Exception:
            pass

    @app.websocket("/ws/telemetry")
    async def ws_telemetry(ws: WebSocket):
        await ws.accept()
        telemetry_ws_clients.add(ws)
        try:
            while True:
                await ws.send_json(collect_hardware_telemetry(HERE.parent / "world_sentinel_outputs"))
                await asyncio.sleep(2.0)
        except Exception:
            telemetry_ws_clients.discard(ws)

    @app.post("/cameras/homography")
    async def set_camera_homography(payload: HomographyPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        meta = ttc_predictor.set_homography(payload.camera_id, payload.image_pts, payload.world_pts)
        json_logger.emit("INFO", "homography_calibrated", camera_id=payload.camera_id)
        return {"ok": True, **meta}

    @app.get("/roi-zones")
    async def get_roi_zones(camera_id: str = ""):
        if camera_id.strip():
            return {"ok": True, "camera_id": camera_id.strip(), "zones": roi_zones_store.get(camera_id.strip(), [])}
        return {"ok": True, "all_zones": roi_zones_store}

    @app.post("/roi-zones")
    async def save_roi_zones(payload: RoiZoneSyncPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        roi_zones_store[payload.camera_id.strip()] = payload.zones[:30]
        json_logger.emit("INFO", "roi_zones_updated", camera_id=payload.camera_id, count=len(payload.zones))
        return {"ok": True, "camera_id": payload.camera_id.strip(), "count": len(payload.zones)}

    @app.post("/factory/auto-annotate")
    async def factory_auto_annotate(payload: AutoAnnotatePayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(payload.image_base64)

        def _run_aa() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                return {"ok": False, "error": "Invalid image"}
            boxes = ai_factory.auto_annotate_image(img, label=payload.label, yolo_model=engine.model if engine.loaded else None)
            return {"ok": True, "count": len(boxes), "annotations": boxes}

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_aa)

    @app.post("/ml/forecast")
    async def ml_forecast(payload: MlForecastPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        fc = holt_winters_forecast(payload.series, horizon=payload.horizon)
        anom = None
        if payload.feature_matrix and payload.current_row:
            anom = score_multivariate_anomaly(payload.feature_matrix, payload.current_row, payload.feature_names or None)
        return {"ok": True, "forecast": fc, "anomaly": anom}

    @app.get("/system/telemetry")
    async def system_telemetry():
        return collect_hardware_telemetry(HERE.parent / "world_sentinel_outputs")

    @app.get("/system/storage")
    async def system_storage():
        return storage_mgr.get_storage_stats()

    @app.post("/system/backup")
    async def system_backup(x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        res = storage_mgr.create_hot_backup()
        json_logger.emit("INFO", "hot_backup_created", result=res)
        return res

    @app.post("/system/prune")
    async def system_prune(x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return storage_mgr.enforce_disk_quota()

    @app.post("/system/lock-evidence")
    async def system_lock_evidence(payload: LockEvidencePayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return storage_mgr.lock_evidence(payload.filename, payload.sha256, payload.reason)

    @app.get("/taxonomy")
    async def get_taxonomy():
        return {"ok": True, **state["taxonomy"]}

    @app.post("/omni/ingest")
    async def omni_ingest(payload: OmniIngestPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(payload.content_base64)
        if payload.async_mode:
            job = omni_queue.enqueue(
                filename=payload.filename,
                data=raw,
                label=payload.label,
                display_name=payload.display_name,
                category=payload.category,
                auto_enroll=payload.auto_enroll,
            )
            return {"ok": True, "async": True, "job": job}
        res = ingest_omni_file(
            filename=payload.filename,
            data=raw,
            label=payload.label,
            display_name=payload.display_name,
            category=payload.category,
            gallery=gallery,
            auto_enroll=payload.auto_enroll,
        )
        if res.get("discovered_classes"):
            engine.set_classes(list(dict.fromkeys(engine.classes + res["discovered_classes"])))
        return res

    @app.get("/omni/jobs")
    async def list_omni_jobs(limit: int = 40):
        return {"ok": True, "jobs": omni_queue.list_jobs(limit=limit)}

    @app.get("/omni/jobs/{job_id}")
    async def get_omni_job(job_id: str):
        job = omni_queue.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        return {"ok": True, "job": job}

    @app.post("/omni/jobs/{job_id}/cancel")
    async def cancel_omni_job(job_id: str, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return {"ok": True, "cancelled": omni_queue.cancel(job_id)}

    @app.post("/vision/liveness-ocr")
    async def vision_liveness_ocr(payload: LivenessOcrPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(payload.image_base64)

        def _run_lo() -> dict[str, Any]:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            frame = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                return {"ok": False, "error": "Invalid image"}
            faces = gallery.detect_face_boxes(frame)
            face_checks: list[dict[str, Any]] = []
            h_f, w_f = frame.shape[:2]
            for fb in faces[:12]:
                x1, y1, x2, y2 = [max(0, int(v)) for v in fb]
                crop = frame[min(y1, h_f - 1) : min(y2, h_f), min(x1, w_f - 1) : min(x2, w_f)]
                lv = check_face_liveness(crop)
                lv["box"] = fb
                face_checks.append(lv)
            ocr = scan_ocr_and_codes(frame)
            return {"ok": True, "face_liveness": face_checks, "ocr": ocr}

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(engine.executor, _run_lo)

    @app.get("/reid/timeline")
    async def get_reid_timeline(entity_id: str = "", limit: int = 80):
        return reid_tracker.get_journey_timeline(entity_id=entity_id, limit=limit)

    @app.get("/active-learning")
    async def get_active_learning(status: str = "PENDING", limit: int = 50):
        return {"ok": True, "items": gallery.list_uncertain_samples(status=status, limit=limit)}

    @app.post("/active-learning/{item_id}/resolve")
    async def resolve_active_learning(item_id: int, payload: ActiveLearningResolvePayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        return gallery.resolve_uncertain_sample(item_id, action=payload.action, verified_label=payload.verified_label)

    @app.post("/reports/executive")
    async def generate_executive_report(payload: ExecutiveReportPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        fmt = payload.format.strip().lower()
        data_dict = payload.model_dump()
        if fmt == "pdf":
            blob = generate_executive_pdf(data_dict)
            mime = "application/pdf"
            ext = "pdf"
        else:
            blob = generate_executive_xlsx(data_dict)
            mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            ext = "xlsx"
        return {
            "ok": True,
            "format": ext,
            "mime": mime,
            "size_bytes": len(blob),
            "content_base64": base64.b64encode(blob).decode("ascii"),
        }

    @app.post("/ingest-all")
    async def ingest_all_formats(payload: IngestAllPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        raw = _decode_b64_bytes(payload.content_base64)
        res = ingest_omni_file(
            filename=payload.filename,
            data=raw,
            label=payload.label,
            display_name=payload.display_name,
            category=payload.category,
            gallery=gallery,
            auto_enroll=payload.auto_enroll,
        )
        if res.get("discovered_classes"):
            merged = list(dict.fromkeys(engine.classes + res["discovered_classes"]))
            engine.set_classes(merged)
        return res

    @app.post("/cameras/start")
    async def start_camera(payload: CameraStartPayload, x_service_secret: str | None = Header(default=None)):
        import re

        check_secret(x_service_secret)
        cid = payload.camera_id.strip()
        if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", cid):
            raise HTTPException(status_code=400, detail="Invalid camera_id")
        old = workers.pop(cid, None)
        if old:
            old.stop()
        worker = RingBufferCameraWorker(
            cid,
            payload.source.strip(),
            engine,
            compliance,
            lambda: state["flags"],
            video_recorder=video_recorder,
        )
        workers[cid] = worker
        worker.start()
        return {"ok": True, "camera_id": cid, "health": worker.health, "stream_path": f"/stream/{cid}"}

    @app.post("/cameras/stop")
    async def stop_camera(payload: CameraStopPayload, x_service_secret: str | None = Header(default=None)):
        check_secret(x_service_secret)
        w = workers.pop(payload.camera_id.strip(), None)
        if w:
            w.stop()
        return {"ok": True, "stopped": bool(w)}

    @app.get("/stream/{camera_id}")
    async def stream_camera(camera_id: str, sub_stream: bool = False):
        worker = workers.get(camera_id)
        if not worker:
            raise HTTPException(status_code=404, detail="Camera stream not started on bridge")

        async def gen():
            while True:
                with worker._lock:
                    jpg = getattr(worker, "latest_sub_jpeg", b"") if sub_stream else b""
                    if not jpg:
                        jpg = worker.latest_jpeg
                if jpg:
                    yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
                await asyncio.sleep(0.12 if sub_stream else 0.05)

        return StreamingResponse(gen(), media_type="multipart/x-mixed-replace; boundary=frame")

    g_info = gallery.engine_info()
    print(
        "[VIGIL BRIDGE READY] "
        f"model={engine.model_name} loaded={engine.loaded} device={engine.device} ({engine.backend}) | "
        f"face_engine={g_info.get('face_engine')} ready={g_info.get('face_engine_ready')} | "
        f"gallery={len(gallery.list_entities())} profiles | catalog={len(self_learner.active_class_names())} classes"
    )
    if engine.load_error:
        print(f"[VIGIL BRIDGE WARN] YOLO load note: {engine.load_error}")
    return app


def run_selftest() -> None:
    rf = SevenLayerRealismFilter(consensus_n=2, consensus_m=3)
    comp = LiveComplianceEngine(rf)
    flags = {"realism_geom_filter": True, "realism_static_masking": True, "ppe_safety_engine": True, "fire_smoke_engine": True}

    # Test Layer-1 rejects microscopic speck and accepts realistic person + hard hat
    dets = [
        Detection(label="person", confidence=0.92, box=[100, 60, 260, 420], track_id="W-1", category="everyday"),
        Detection(label="hard hat", confidence=0.90, box=[145, 58, 215, 115], track_id="H-1", category="ppe"),
        Detection(label="mobile phone", confidence=0.40, box=[1, 1, 4, 4], track_id="SP-1", category="electronics"),
    ]
    filtered = rf.filter_detections(dets, None, 640, 480, "TestCam", flags, single_shot=True)
    assert len(filtered) == 2, f"Expected 2 realistic detections, got {len(filtered)}"

    res = comp.evaluate_frame(filtered, None, "TestCam", flags)
    assert res["scores"]["domains"]["ppe"] == 50.0, f"Expected 50% PPE (hat OK, vest missing), got {res['scores']}"

    # Test Universal Trainer on text directives + CSV roster
    u = ingest_universal_file("rules.txt", b"CLASSES: welding shield, gas mask\nAll operators must wear gloves.", "sop", "Safety SOP")
    assert "welding shield" in u["discovered_classes"]
    assert len(u["chunks"]) == 1

    roster = parse_roster_file("roster.csv", b"memberCode,fullName,department\nSTU-01,Ayesha,Lab\n")
    assert len(roster) == 1 and roster[0]["fullName"] == "Ayesha"

    # Test 10x Predictive Physics TTC (car approaching pedestrian head-on)
    ttc = TrajectoryTTCPredictor(pixels_per_meter=20.0)
    ttc.update_and_predict("cam1", [{"tid": 1, "label": "car", "center": (0, 100)}, {"tid": 2, "label": "person", "center": (120, 100)}], now_override=100.0)
    alerts = ttc.update_and_predict("cam1", [{"tid": 1, "label": "car", "center": (40, 100)}, {"tid": 2, "label": "person", "center": (120, 100)}], now_override=100.5)
    assert len(alerts) == 1 and alerts[0]["ttcSeconds"] <= 3.5, f"Expected TTC prediction alert, got {alerts}"

    # Test Universal Sound Classifier across all sound categories
    assert UniversalSoundClassifier.classify(-25.0, -4.0, 4200.0, 0.35)["category"] == "glass"
    assert UniversalSoundClassifier.classify(-24.0, -2.0, 1200.0, 0.15)["category"] == "gunshot"
    assert UniversalSoundClassifier.classify(-18.0, -10.0, 2200.0, 0.12, harmonicity=0.75)["category"] == "alarm"
    assert UniversalSoundClassifier.classify(-14.0, -6.0, 2500.0, 0.22, harmonicity=0.20)["category"] == "distress"
    assert UniversalSoundClassifier.classify(-26.0, -20.0, 5600.0, 0.42)["category"] == "gas_hiss"
    assert "yolo26l.pt" in FREE_POWERFUL_VISION_MODELS and "yoloe-26l-seg.pt" in FREE_POWERFUL_VISION_MODELS

    # Test categories.json, quality pipeline, sandboxed ingestion & UniversalGallery
    cats = _load_categories_file()
    assert "animals" in cats["categories"] and "hardware_tech" in cats["categories"]
    import numpy as np  # type: ignore

    dark_img = np.full((40, 40, 3), 25, dtype=np.uint8)
    q = assess_image_quality(dark_img)
    assert q["needs_enhancement"] is True and q["resolution_tier"] == "LOW-RES"
    enh, steps = enhance_low_quality(dark_img, q, fast_mode=True)
    assert enh is not None and len(steps) >= 1
    up, did_up = upscale_small_crop(dark_img, min_dim=96, trigger_below=60)
    assert did_up is True and up.shape[0] >= 96

    sb = ingest_any_file_sandboxed("probe.py", b"CLASSES: raspberry pi 5\nimport os; raise RuntimeError('never run')", auto_enroll=False)
    assert sb["status"] == "Indexed" and "raspberry pi 5" in sb["discovered_classes"]

    import tempfile

    with tempfile.TemporaryDirectory() as td:
        g = UniversalGallery(td)
        e = g.upsert_entity("99999", "Test Entity", "person", "Student")
        assert e["entity_id"] == "99999" and len(g.list_entities("Test")) == 1
        assert g.log_detection("Cam1", "test", "person", "99999", "Test Entity", "Student", 0.91) is True
        csv_txt, _, _ = g.export_logs("detections_csv")
        assert "99999_Test_Entity" in csv_txt

    # Test Multi-YOLO WBF fusion
    fused = weighted_boxes_fusion(
        {
            "yolo26l.pt": [{"label": "person", "confidence": 0.90, "box": [10, 10, 110, 210]}],
            "yolo11n.pt": [{"label": "person", "confidence": 0.80, "box": [14, 12, 112, 212]}],
        },
        weights={"yolo26": 1.0, "yolo11": 0.85},
    )
    assert len(fused) == 1 and "WBF" in fused[0]["model_used"] and "yolo26l.pt" in YOLO_MODEL_CATALOG

    # Test All-Weather Fog/Haze classifier + DCP dehazing
    fog_frame = np.full((120, 160, 3), 185, dtype=np.uint8)
    fog_frame[20:90, 40:100] = (160, 165, 170)
    w_info = classify_weather_condition(fog_frame)
    assert w_info["condition"] == "Fog/Haze", f"Expected Fog/Haze, got {w_info}"
    dehazed, w_applied = restore_all_weather(fog_frame, weather_info=w_info, mode="auto", strength=1.0)
    assert dehazed.shape == fog_frame.shape and "dehaze_dcp" in w_applied["applied_filters"], f"Expected DCP dehaze, got {w_applied}"

    # Test Class-Aware Soft-NMS keeps two overlapping person boxes (IoU ~ 0.45)
    soft_kept = class_aware_soft_nms(
        [
            {"label": "person", "confidence": 0.90, "box": [0, 0, 100, 100]},
            {"label": "person", "confidence": 0.82, "box": [38, 0, 138, 100]},
        ],
        iou_thr=0.50,
        sigma=0.50,
        score_thr=0.14,
    )
    assert len(soft_kept) == 2, f"Expected Soft-NMS to keep both overlapping person boxes, got {soft_kept}"

    # Test margin-gap ambiguity rejection on two competing identical embeddings
    with tempfile.TemporaryDirectory() as td2:
        import cv2 as _cv2  # type: ignore

        g2 = UniversalGallery(td2)
        test_crop = np.full((96, 96, 3), 120, dtype=np.uint8)
        _cv2.rectangle(test_crop, (24, 24), (72, 72), (60, 180, 220), -1)
        ok_jpg, enc = _cv2.imencode(".jpg", test_crop)
        assert ok_jpg
        raw_jpg = enc.tobytes()
        g2.upsert_entity("A01", "Twin One", "person", "Student", image_bytes_list=[(raw_jpg, "a.jpg", "front", "neutral", "indoor")])
        g2.upsert_entity("A02", "Twin Two", "person", "Student", image_bytes_list=[(raw_jpg, "b.jpg", "front", "neutral", "indoor")])
        amb = g2.match_crop(test_crop, threshold=0.50, margin_gap=0.04)
        assert amb is not None and amb.get("ambiguous") is True and amb.get("full_name") == "Unknown / Verifying...", f"Expected ambiguous match, got {amb}"

    # --- Ultra-Pro Master Pillar Selftests ---
    # 1. 18-Sector Taxonomy Config
    tax = _load_taxonomy_file()
    assert len(tax.get("sectors", {})) >= 18, f"Expected 18+ sectors, got {len(tax.get('sectors', {}))}"

    # 2. ScalableVectorIndex (FAISS HNSW or NumPy Matrix)
    sidx = ScalableVectorIndex(hnsw_threshold=500)
    sidx.rebuild([("E1", [1.0, 0.0, 0.0, 0.0]), ("E2", [0.0, 1.0, 0.0, 0.0])])
    hits = sidx.search([0.99, 0.01, 0.0, 0.0], top_k=1)
    assert hits and hits[0][0] == "E1", f"Expected E1 top hit, got {hits}"

    # 3. Magic-byte EXE-as-JPG blocker + fuzzy RFC-4180 CSV + EML + VCF + GeoJSON
    bad_jpg = verify_magic_bytes("fake.jpg", b"MZ\x90\x00\x03\x00\x00\x00")
    assert bad_jpg["blocked"] is True, f"Expected EXE spoof blocked, got {bad_jpg}"
    fuzzy_tbl = parse_structured_table_fuzzy(
        "messy.csv",
        b'\xef\xbb\xbfSAP ID,Full Name,Designation,Dept\n79209,"Ali, Muhammad",Student,CS\n',
    )
    assert fuzzy_tbl["mapped_count"] == 1 and fuzzy_tbl["records"][0]["fullName"] == "Ali, Muhammad", f"Fuzzy CSV failed: {fuzzy_tbl}"
    eml_res = ingest_omni_file("notice.eml", b"From: hr@example.com\r\nSubject: Safety Check\r\n\r\nWear hard hats.", auto_enroll=False)
    assert eml_res["ok"] is True and eml_res["file_type"] == "email"
    vcf_res = ingest_omni_file("contact.vcf", b"BEGIN:VCARD\nFN:Dr. Sara\nTEL:+923001234567\nEND:VCARD", auto_enroll=False)
    assert vcf_res["ok"] is True and vcf_res["items_count"] == 1
    geo_res = ingest_omni_file("fence.geojson", b'{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"Gate A"},"geometry":{"type":"Polygon","coordinates":[]}}]}', auto_enroll=False)
    assert geo_res["ok"] is True and len(geo_res["geofences"]) == 1

    # 4. Passive Face Liveness & OCR Engine
    lv_glare = check_face_liveness(np.full((128, 128, 3), 252, dtype=np.uint8))
    assert lv_glare["is_live"] is False and lv_glare["spoof_reason"] == "screen_specular_glare", f"Expected glare spoof, got {lv_glare}"
    ocr_res = scan_ocr_and_codes(np.full((120, 240, 3), 120, dtype=np.uint8))
    assert ocr_res["ok"] is True

    # 5. Shadow-Mode Promotion Gate
    assert CustomAIFactory.evaluate_shadow_gate(0.72, 0.85)["promote"] is False
    assert CustomAIFactory.evaluate_shadow_gate(0.86, 0.85)["promote"] is True

    # 6. Executive Multi-Sheet XLSX & PDF Report Generation
    xlsx_bytes = generate_executive_xlsx({"kpis": {"Overall Compliance %": 94.2}, "audit_chain_hash": "TESTHASH"})
    assert xlsx_bytes[:4] == b"PK\x03\x04", "Invalid XLSX ZIP header"
    pdf_bytes = generate_executive_pdf({"kpis": {"Overall Compliance %": 94.2}, "audit_chain_hash": "TESTHASH"})
    assert pdf_bytes[:5] == b"%PDF-", "Invalid PDF header"

    # --- Omni-Acoustic Global Sound & Audio-Visual Fusion Selftests ---
    with tempfile.TemporaryDirectory() as td_snd:
        se = OmniSoundEngine(td_snd)
        assert len(se.taxonomy.get("domains", {})) == 8, f"Expected 8 sound domains, got {len(se.taxonomy.get('domains', {}))}"

        # Overlapping synthetic audio: siren (1400 Hz) + high-freq gas hiss noise + gunshot spike
        sr = 16000
        t = np.linspace(0, 1.0, sr, endpoint=False, dtype=np.float32)
        rng = np.random.default_rng(7)
        siren_sig = 0.25 * np.sin(2 * np.pi * 1400.0 * t)
        hiss_sig = 0.22 * rng.normal(0.0, 1.0, size=sr).astype(np.float32)
        hiss_sig = np.diff(hiss_sig, prepend=0.0)
        mixed = np.clip(siren_sig + hiss_sig, -0.95, 0.95)
        mixed[4000] = 0.99  # gunshot impulse spike
        wav_mix = encode_wav_bytes(mixed, sr)

        se.set_custom_prompts(add_prompt="propane tank hissing")
        se.fusion.record_visual_event("cam_1", "Lab", ["person", "smoke"])
        res_snd = se.analyze_audio(wav_mix, source_id="selftest_mic", camera_id="cam_1", zone_name="Lab", save_evidence=True)
        assert res_snd["ok"] is True and len(res_snd["events"]) >= 2, f"Expected polyphonic detections, got {res_snd}"
        assert len(res_snd["fusions"]) >= 1, f"Expected Audio-Visual fusion verdict, got {res_snd['fusions']}"

        # Industrial anomaly detector warm-up + fault spike
        normal_hum = 0.08 * np.sin(2 * np.pi * 120.0 * t)
        for _ in range(5):
            se.anomaly.score_frame("gen_room", normal_hum, sr)
        fault_screech = 0.35 * np.sin(2 * np.pi * 4200.0 * t)
        anom = se.anomaly.score_frame("gen_room", fault_screech, sr)
        assert anom["is_anomaly"] is True, f"Expected industrial anomaly spike, got {anom}"

        # Audio cyber tamper (dead mic cut)
        tamper = se.analyze_audio(encode_wav_bytes(np.zeros(sr, dtype=np.float32), sr), source_id="dead_mic", save_evidence=False)
        assert tamper["tamper"]["tampered"] is True and tamper["tamper"]["reason"] == "microphone_muted_or_cut"

        # Voiceprint enrollment & match
        spk_wave = (0.3 * np.sin(2 * np.pi * 190.0 * t) + 0.15 * np.sin(2 * np.pi * 570.0 * t)).astype(np.float32)
        se.voiceprints.enroll_voiceprint("79209", "Muhammad Abdullah Ali", [spk_wave], sr)
        sp_match = se.voiceprints.identify_speaker(spk_wave, sr, threshold=0.80)
        assert sp_match["matched"] is True and sp_match["member_code"] == "79209", f"Voiceprint match failed: {sp_match}"

    # --- 10-Pillar Enterprise Refactor Selftests ---
    # 1. 4-Point Homography + Constant-Acceleration Kalman TTC
    ttc_h = TrajectoryTTCPredictor()
    ttc_h.set_homography("camH", [[0, 0], [100, 0], [100, 100], [0, 100]], [[0, 0], [10, 0], [10, 10], [0, 10]])
    ttc_h.update_and_predict("camH", [{"tid": 1, "label": "car", "center": (0, 50)}, {"tid": 2, "label": "person", "center": (60, 50)}], now_override=10.0)
    h_alerts = ttc_h.update_and_predict("camH", [{"tid": 1, "label": "car", "center": (20, 50)}, {"tid": 2, "label": "person", "center": (60, 50)}], now_override=10.5)
    assert len(h_alerts) == 1 and h_alerts[0]["calibratedHomography"] is True, f"Homography Kalman TTC failed: {h_alerts}"

    # 2. Holt-Winters ML Forecaster + Isolation Forest Anomaly Attributions
    hw = holt_winters_forecast([95, 93, 91, 89, 88, 86], horizon=5)
    assert hw["ok"] is True and len(hw["points"]) == 5 and "ci_low" in hw["points"][0]
    iso = score_multivariate_anomaly([[10, 2], [11, 2.1], [9.5, 1.9], [10.2, 2.0]], [35, 12], ["latency_ms", "error_rate"])
    assert iso["is_anomaly"] is True and len(iso["attributions"]) == 2

    # 3. Tight AI Auto-Annotation (non-hardcoded bounds)
    import cv2 as _cv2_aa  # type: ignore

    syn_img = np.full((200, 200, 3), 20, dtype=np.uint8)
    _cv2_aa.rectangle(syn_img, (20, 40), (90, 160), (240, 240, 240), -1)
    aa_boxes = CustomAIFactory.auto_annotate_image(syn_img, label="badge", yolo_model=None)
    assert len(aa_boxes) == 1 and aa_boxes[0]["yolo_xywh"] != [0.5, 0.5, 0.86, 0.86], f"Expected tight non-constant bbox, got {aa_boxes}"

    # 4. Storage Lifecycle Hot Backup & Quota
    with tempfile.TemporaryDirectory() as td_st:
        sm = StorageLifecycleManager(td_st, max_quota_gb=1.0)
        bk = sm.create_hot_backup()
        assert bk["ok"] is True and bk["retained_backups"] == 1
        sm.lock_evidence("crit.wav", "abc123", "test")
        assert "crit.wav" in sm.list_locked_names()

    # 5. Live Hardware Telemetry
    tel = collect_hardware_telemetry(HERE.parent)
    assert tel["ok"] is True and "cpu_pct" in tel and "ram_pct" in tel and "disk_pct" in tel

    print("VISION_SERVICE SELFTEST OK — ALL 10 ENTERPRISE PILLARS (Homography+Kalman, Holt-Winters+IsolationForest, Auto-Annotator, Storage Hot Backup, Telemetry, Omni-Acoustic, 80+ Ingestor, 18-Sectors, All-Weather, 7-Layer Realism) verified.")


def main() -> None:
    try:
        from dotenv import load_dotenv  # type: ignore

        load_dotenv(HERE.parent / ".env", override=True)
    except Exception:
        pass

    parser = argparse.ArgumentParser(description="Vigil Sentinel Pro — Vision Bridge Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("VISION_SERVICE_PORT", "8001")))
    parser.add_argument("--model", default=os.environ.get("YOLO_WORLD_MODEL", "yolo26n.pt"))
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args()

    if args.selftest:
        run_selftest()
        return

    import uvicorn  # type: ignore

    app = build_app(args.model)
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
