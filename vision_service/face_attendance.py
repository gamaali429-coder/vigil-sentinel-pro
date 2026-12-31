#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Multi-Person Face Attendance & 60s Come/Out Emitter
========================================================================
Detects EVERY face in a frame independently via InsightFace (512-D ArcFace)
and emits one rate-limited attendance sighting per recognized person (60s cooldown
per ID), instead of only checking faces[0].
"""

from __future__ import annotations

import math
import time
from typing import Any


def cosine_sim(a: list[float], b: list[float]) -> float:
    n = min(len(a), len(b))
    if n == 0:
        return 0.0
    dot = sum(a[i] * b[i] for i in range(n))
    na = math.sqrt(sum(a[i] * a[i] for i in range(n)))
    nb = math.sqrt(sum(b[i] * b[i] for i in range(n)))
    if na < 1e-8 or nb < 1e-8:
        return 0.0
    return dot / (na * nb)


class FaceAttendanceEngine:
    def __init__(self, emit_interval_sec: float = 60.0) -> None:
        self.emit_interval_sec = emit_interval_sec
        self.gallery: list[dict[str, Any]] = []
        self.last_emitted: dict[str, float] = {}
        self.insight_app: Any = None
        self._try_load_insightface()

    def _try_load_insightface(self) -> None:
        try:
            import onnxruntime as ort  # type: ignore
            from insightface.app import FaceAnalysis  # type: ignore

            available = ort.get_available_providers()
            providers = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in available] or ["CPUExecutionProvider"]
            ctx_id = 0 if "CUDAExecutionProvider" in providers else -1
            from pathlib import Path
            model_root = str(Path(__file__).resolve().parent.parent / "world_sentinel_outputs" / "models" / "insightface")
            Path(model_root).mkdir(parents=True, exist_ok=True)
            app = FaceAnalysis(name="buffalo_l", root=model_root, providers=providers)
            app.prepare(ctx_id=ctx_id, det_size=(640, 640))
            self.insight_app = app
        except Exception:
            self.insight_app = None

    def update_gallery(self, embeddings: list[dict[str, Any]]) -> None:
        self.gallery = list(embeddings)

    def extract_embedding_from_image(self, img: Any) -> list[float]:
        if self.insight_app is not None and img is not None:
            try:
                faces = self.insight_app.get(img)
                if faces:
                    best = max(faces, key=lambda f: float((f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1])))
                    vec = best.normed_embedding.tolist()
                    return [round(float(v), 6) for v in vec]
            except Exception:
                pass
        return []

    def match_frame(self, frame: Any, camera_name: str, threshold: float = 0.36) -> list[dict[str, Any]]:
        """Matches EVERY face detected in `frame` independently and returns all newly matched people."""
        if not self.gallery or frame is None or self.insight_app is None:
            return []

        now = time.time()
        matches: list[dict[str, Any]] = []
        try:
            faces = self.insight_app.get(frame) or []
        except Exception:
            return []

        for face in faces:
            probe = face.normed_embedding.tolist()
            best_score = 0.0
            best_item: dict[str, Any] | None = None
            for item in self.gallery:
                emb = item.get("embedding") or []
                if len(emb) != len(probe):
                    continue
                score = cosine_sim(probe, emb)
                if score > best_score:
                    best_score = score
                    best_item = item

            if best_item and best_score >= threshold:
                code = str(best_item.get("code", "FACE-AUTO"))
                if now - self.last_emitted.get(code, 0.0) >= self.emit_interval_sec:
                    self.last_emitted[code] = now
                    matches.append(
                        {
                            "studentCode": code,
                            "studentName": str(best_item.get("name", code)),
                            "cameraName": camera_name,
                            "confidence": round(best_score, 4),
                            "matchPct": round(max(0.0, min(100.0, best_score * 100.0)), 1),
                            "box": [round(float(v), 1) for v in face.bbox.tolist()],
                        }
                    )
        return matches
