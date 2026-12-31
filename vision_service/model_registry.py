#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Pre-trained Model Registry, Licence Directory & Safe Installer
==============================================================
Lists every supported model with its verified official URL, licence terms,
approximate weight size, expected speed on CPU/GPU, and real local install status.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent

MODELS_CATALOG: list[dict[str, Any]] = [
    {
        "id": "yolo26n.pt",
        "name": "YOLO26 Nano",
        "category": "Primary Fast Detector",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 5.5,
        "speed_cpu": "Fast (~25–45 ms)",
        "speed_gpu": "Ultra-fast (~2–5 ms)",
        "install_method": "ultralytics",
        "local_path": "yolo26n.pt",
        "notes": "Fast NMS-free edge detector.",
    },
    {
        "id": "yolo26l.pt",
        "name": "YOLO26 Large",
        "category": "Primary High-Accuracy Detector",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 53.2,
        "speed_cpu": "Medium (~180–350 ms)",
        "speed_gpu": "Fast (~8–15 ms)",
        "install_method": "ultralytics",
        "local_path": "yolo26l.pt",
        "notes": "Main high-accuracy detector active by default.",
    },
    {
        "id": "yolo26n-pose.pt",
        "name": "YOLO26 Nano Pose",
        "category": "Body Skeleton & Posture",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 7.5,
        "speed_cpu": "Fast (~40–80 ms)",
        "speed_gpu": "Ultra-fast (~4–8 ms)",
        "install_method": "ultralytics",
        "local_path": "yolo26n-pose.pt",
        "notes": "17-keypoint COCO skeleton + standing/sitting/walking/running/fallen.",
    },
    {
        "id": "yolov8s-worldv2.pt",
        "name": "YOLO-World v2 Small",
        "category": "Open-Vocabulary (Zero Training)",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 25.0,
        "speed_cpu": "Medium (~140–280 ms)",
        "speed_gpu": "Fast (~6–12 ms)",
        "install_method": "ultralytics_world",
        "local_path": "yolov8s-worldv2.pt",
        "notes": "Detects any custom object name typed in Object Catalog with zero retraining.",
    },
    {
        "id": "yolo11n.pt",
        "name": "YOLO11 Nano",
        "category": "Complementary Detector (Ensemble)",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 5.4,
        "speed_cpu": "Fast (~25–45 ms)",
        "speed_gpu": "Ultra-fast (~2–5 ms)",
        "install_method": "ultralytics",
        "local_path": "yolo11n.pt",
        "notes": "Pairs with YOLO26 in WBF ensemble mode.",
    },
    {
        "id": "buffalo_l",
        "name": "InsightFace buffalo_l (ArcFace + Gender/Age + 106-pt)",
        "category": "Face Recognition, Attributes & Mesh",
        "url": "https://github.com/deepinsight/insightface",
        "license": "Code: MIT · Pre-trained weights: Non-Commercial Research Only",
        "size_mb": 288.0,
        "speed_cpu": "Medium (~120–260 ms)",
        "speed_gpu": "Fast (~10–25 ms)",
        "install_method": "insightface",
        "local_path": "world_sentinel_outputs/models/insightface/models/buffalo_l",
        "notes": "Includes det_10g, w600k_r50 (512-D), genderage.onnx, 2d106det.onnx, 1k3d68.onnx.",
    },
    {
        "id": "mediapipe",
        "name": "Google MediaPipe (Face Mesh & Hands)",
        "category": "Dense Face Mesh & Hands/Fingers",
        "url": "https://github.com/google-ai-edge/mediapipe",
        "license": "Apache-2.0 (commercial friendly)",
        "size_mb": 35.0,
        "speed_cpu": "Fast (~20–45 ms)",
        "speed_gpu": "Fast",
        "install_method": "pip_optional",
        "pip_pkg": "mediapipe",
        "notes": "Optional 21-point hand/finger landmarks; InsightFace 106-pt covers face mesh natively.",
    },
    {
        "id": "groundingdino",
        "name": "GroundingDINO",
        "category": "Open-Vocabulary Grounding",
        "url": "https://github.com/IDEA-Research/GroundingDINO",
        "license": "Apache-2.0",
        "size_mb": 690.0,
        "speed_cpu": "Slow (~2–6 s)",
        "speed_gpu": "Fast (~60–140 ms)",
        "install_method": "external_gpu",
        "notes": "Requires GPU + transformers/groundingdino package for real-time use.",
    },
    {
        "id": "sam2",
        "name": "Meta SAM 2 (Segment Anything 2)",
        "category": "Exact Object Outlines / Masks",
        "url": "https://github.com/facebookresearch/sam2",
        "license": "Apache-2.0",
        "size_mb": 160.0,
        "speed_cpu": "Slow (~1.5–4 s)",
        "speed_gpu": "Fast (~30–90 ms)",
        "install_method": "external_gpu",
        "notes": "Pixel-accurate masks; recommended with CUDA GPU.",
    },
    {
        "id": "owlv2",
        "name": "Google OWLv2",
        "category": "Open-Vocabulary Vision",
        "url": "https://huggingface.co/models",
        "license": "Apache-2.0",
        "size_mb": 610.0,
        "speed_cpu": "Slow (~2–5 s)",
        "speed_gpu": "Medium (~80–160 ms)",
        "install_method": "external_gpu",
        "notes": "Hugging Face Transformers zero-shot detector; best with CUDA GPU.",
    },
    {
        "id": "florence2",
        "name": "Microsoft Florence-2",
        "category": "Vision-Language Tagging & Captioning",
        "url": "https://huggingface.co/models",
        "license": "MIT",
        "size_mb": 460.0,
        "speed_cpu": "Slow (~2–6 s)",
        "speed_gpu": "Fast (~90–220 ms)",
        "install_method": "external_gpu",
        "notes": "Rich captioning & unknown-object naming; requires transformers + GPU.",
    },
    {
        "id": "megadetector",
        "name": "MegaDetector (Animals/People/Vehicles)",
        "category": "Wildlife & Animal Detection",
        "url": "https://github.com/agentmorris/MegaDetector",
        "license": "MIT",
        "size_mb": 120.0,
        "speed_cpu": "Medium",
        "speed_gpu": "Fast",
        "install_method": "external_gpu",
        "notes": "Specialized animal/camera-trap detector. Open-vocab YOLO-World covers common animals out of the box.",
    },
    {
        "id": "speciesnet",
        "name": "Google SpeciesNet",
        "category": "Wildlife Species Classifier",
        "url": "https://github.com/google/cameratrapai",
        "license": "Apache-2.0",
        "size_mb": 220.0,
        "speed_cpu": "Medium",
        "speed_gpu": "Fast",
        "install_method": "external_gpu",
        "notes": "Fine-grained animal species classification.",
    },
    {
        "id": "whisper",
        "name": "OpenAI Whisper (Speech-to-Text)",
        "category": "Audio / Emergency Keywords (English & Roman Urdu)",
        "url": "https://github.com/openai/whisper",
        "license": "MIT",
        "size_mb": 140.0,
        "speed_cpu": "Medium (tiny/base)",
        "speed_gpu": "Fast",
        "install_method": "pip_optional",
        "pip_pkg": "faster-whisper",
        "notes": "Wrapped with strict script_guard so output is ONLY English or Roman Urdu (never Devanagari or Urdu script).",
    },
    {
        "id": "bytetrack",
        "name": "ByteTrack Multi-Object Tracker",
        "category": "Persistent Tracking IDs",
        "url": "https://github.com/ifzhang/ByteTrack",
        "license": "MIT",
        "size_mb": 0.0,
        "speed_cpu": "Ultra-fast (<1 ms)",
        "speed_gpu": "Ultra-fast (<1 ms)",
        "install_method": "builtin",
        "notes": "Built-in persistent IoU/velocity tracking active on every camera.",
    },
    {
        "id": "rtdetr-l.pt",
        "name": "RT-DETR Large",
        "category": "Transformer Object Detector",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 66.0,
        "speed_cpu": "Slow (~350–650 ms)",
        "speed_gpu": "Fast (~12–25 ms)",
        "install_method": "ultralytics",
        "local_path": "rtdetr-l.pt",
        "notes": "End-to-end Vision Transformer detector for crowded and occluded scenes.",
    },
    {
        "id": "yolov8n.pt",
        "name": "YOLOv8 Nano",
        "category": "Lightweight Detector (Ensemble)",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 6.2,
        "speed_cpu": "Fast (~25–45 ms)",
        "speed_gpu": "Ultra-fast (~2–5 ms)",
        "install_method": "ultralytics",
        "local_path": "yolov8n.pt",
        "notes": "Classic fast detector useful for WBF ensemble voting alongside YOLO26.",
    },
    {
        "id": "birdnet",
        "name": "BirdNET-Analyzer (Audio Bird ID)",
        "category": "Audio / Wildlife Bioacoustics",
        "url": "https://github.com/kahst/BirdNET-Analyzer",
        "license": "MIT",
        "size_mb": 45.0,
        "speed_cpu": "Fast (~50–120 ms per 3s clip)",
        "speed_gpu": "Ultra-fast",
        "install_method": "pip_optional",
        "pip_pkg": "birdnetlib",
        "notes": "Identifies bird species by sound when optional birdnetlib package is installed.",
    },
    {
        "id": "paddleocr",
        "name": "PaddleOCR (Text & Plates)",
        "category": "OCR / License Plates & Signs",
        "url": "https://github.com/PaddlePaddle/PaddleOCR",
        "license": "Apache-2.0",
        "size_mb": 110.0,
        "speed_cpu": "Medium (~120–260 ms)",
        "speed_gpu": "Fast (~15–35 ms)",
        "install_method": "pip_optional",
        "pip_pkg": "paddleocr",
        "notes": "High-accuracy multilingual text, ID card, and license-plate OCR.",
    },
    {
        "id": "botsort",
        "name": "BoT-SORT Multi-Object Tracker",
        "category": "Persistent Tracking IDs",
        "url": "https://docs.ultralytics.com/models/",
        "license": "AGPL-3.0 (Enterprise license required for closed-source commercial use)",
        "size_mb": 0.0,
        "speed_cpu": "Ultra-fast (<2 ms)",
        "speed_gpu": "Ultra-fast (<1 ms)",
        "install_method": "builtin",
        "notes": "Built into Ultralytics tracking pipeline for ReID-assisted cross-frame tracking.",
    },
]


def _check_installed(entry: dict[str, Any]) -> bool:
    method = entry.get("install_method")
    if method == "builtin":
        return True
    lp = entry.get("local_path")
    if lp:
        p = ROOT / lp
        if p.exists():
            return True
    if method == "pip_optional":
        pkg = str(entry.get("pip_pkg", "")).replace("-", "_")
        try:
            __import__(pkg)
            return True
        except Exception:
            return False
    return False


def list_models(active_model: str = "yolo26l.pt") -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for entry in MODELS_CATALOG:
        item = dict(entry)
        item["installed"] = _check_installed(entry)
        item["active"] = item["id"] == active_model
        out.append(item)
    return out


def install_model(model_id: str) -> dict[str, Any]:
    entry = next((m for m in MODELS_CATALOG if m["id"] == model_id), None)
    if not entry:
        return {"ok": False, "error": f"Unknown model id: {model_id}"}
    method = entry["install_method"]
    if method == "builtin":
        return {"ok": True, "installed": True, "message": f"{entry['name']} is built in and already active."}
    if method in ("ultralytics", "ultralytics_world"):
        try:
            if method == "ultralytics_world":
                from ultralytics import YOLOWorld  # type: ignore

                YOLOWorld(model_id)
            else:
                from ultralytics import YOLO  # type: ignore

                YOLO(model_id)
            return {"ok": True, "installed": True, "message": f"Downloaded and verified {model_id}."}
        except Exception as exc:
            return {"ok": False, "error": f"Failed to download {model_id}: {exc}"}
    if method == "insightface":
        return {
            "ok": _check_installed(entry),
            "installed": _check_installed(entry),
            "message": "InsightFace buffalo_l weights are managed in world_sentinel_outputs/models/insightface/.",
        }
    return {
        "ok": False,
        "installed": _check_installed(entry),
        "error": (
            f"{entry['name']} requires optional package/GPU setup ({entry.get('notes', '')}). "
            "See official URL: " + entry["url"]
        ),
    }
