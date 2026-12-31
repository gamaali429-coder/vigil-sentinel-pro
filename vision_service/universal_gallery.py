#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Universal Identity Gallery, Multi-Angle Embedding Engine,
Temporal Identity Smoother, Dataset ZIP Importer & Deduplicated Logger
================================================================================
100% Free & Open-Source (SQLite WAL + OpenCV + NumPy + optional InsightFace/FAISS).
Supports humans, animals, retail products, electronics/hardware, vehicles, tools,
and any custom category dynamically — including `<ID>_<Full_Name>/` datasets with
`labels.csv`, `metadata.json`, `detections.csv`, and `detections.json`.
"""

from __future__ import annotations

import collections
import contextlib
import csv
import datetime
import io
import json
import math
import os
import re
import sqlite3
import threading
import time
import zipfile
from pathlib import Path
from typing import Any

from dataset_autoloader import ScalableVectorIndex
from face_engine import InsightFaceEngine, parse_id_and_name
from quality_pipeline import upscale_small_crop


def _now_iso() -> str:
    return datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z"


def _cosine_sim(a: list[float], b: list[float]) -> float:
    n = min(len(a), len(b))
    if n == 0:
        return 0.0
    dot = sum(a[i] * b[i] for i in range(n))
    na = math.sqrt(sum(a[i] * a[i] for i in range(n)))
    nb = math.sqrt(sum(b[i] * b[i] for i in range(n)))
    if na < 1e-8 or nb < 1e-8:
        return 0.0
    return dot / (na * nb)


def _safe_slug(raw: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]", "_", raw.strip())[:64] or "ITEM"


class TemporalIdentitySmoother:
    """5-frame rolling vote window (3-of-5 consensus), identity-lock hysteresis & EMA bounding-box smoothing."""

    def __init__(self, window: int = 5, iou_match: float = 0.35, alpha: float = 0.65, lock_votes: int = 3) -> None:
        self.window = window
        self.iou_match = iou_match
        self.alpha = alpha
        self.lock_votes = lock_votes
        self._tracks: dict[str, dict[str, Any]] = {}
        self._next_id = 1
        self._lock = threading.Lock()

    @staticmethod
    def _iou(a: list[float], b: list[float]) -> float:
        x1, y1 = max(a[0], b[0]), max(a[1], b[1])
        x2, y2 = min(a[2], b[2]), min(a[3], b[3])
        inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        if inter <= 0.0:
            return 0.0
        aa = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
        ab = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
        return inter / (aa + ab - inter)

    def update(self, camera_id: str, detections: list[dict[str, Any]]) -> list[dict[str, Any]]:
        now = time.time()
        with self._lock:
            # Prune stale tracks (>4s unseen)
            stale = [k for k, v in self._tracks.items() if v["cam"] == camera_id and now - v["ts"] > 4.0]
            for k in stale:
                self._tracks.pop(k, None)

            cam_tracks = {k: v for k, v in self._tracks.items() if v["cam"] == camera_id}
            used_tracks: set[str] = set()
            smoothed: list[dict[str, Any]] = []

            for det in detections:
                box = [float(v) for v in (det.get("box") or [0, 0, 0, 0])]
                best_tid = None
                best_iou = 0.0
                for tid, tv in cam_tracks.items():
                    if tid in used_tracks:
                        continue
                    score = self._iou(box, tv["box"])
                    if score > best_iou:
                        best_iou = score
                        best_tid = tid

                if best_tid and best_iou >= self.iou_match:
                    tr = self._tracks[best_tid]
                    used_tracks.add(best_tid)
                    sbox = [
                        round(self.alpha * box[i] + (1.0 - self.alpha) * tr["box"][i], 1)
                        for i in range(4)
                    ]
                    tr["box"] = sbox
                    tr["ts"] = now
                    tr["votes"].append(
                        (
                            str(det.get("entity_id") or "UNKNOWN"),
                            str(det.get("name") or det.get("label") or "Unknown"),
                            str(det.get("category_key") or det.get("category") or "unknown"),
                            str(det.get("role_or_subcategory") or ""),
                            float(det.get("confidence", 0.0)),
                            det.get("ref_image") or "",
                        )
                    )
                else:
                    best_tid = f"{camera_id}-T{self._next_id}"
                    self._next_id += 1
                    votes: collections.deque[tuple[str, str, str, str, float, str]] = collections.deque(maxlen=self.window)
                    votes.append(
                        (
                            str(det.get("entity_id") or "UNKNOWN"),
                            str(det.get("name") or det.get("label") or "Unknown"),
                            str(det.get("category_key") or det.get("category") or "unknown"),
                            str(det.get("role_or_subcategory") or ""),
                            float(det.get("confidence", 0.0)),
                            det.get("ref_image") or "",
                        )
                    )
                    tr = {"cam": camera_id, "box": box, "ts": now, "votes": votes}
                    self._tracks[best_tid] = tr
                    sbox = [round(v, 1) for v in box]

                # Majority vote across rolling window with 3-of-5 consensus & identity-lock hysteresis
                counts = collections.Counter(v[1] for v in tr["votes"])
                top_name, top_count = counts.most_common(1)[0]
                locked = tr.get("locked_name")
                is_confirmed = lambda nm: nm not in ("Unknown", "Verifying", "Unknown / Verifying...", "person", "face", "")
                verifying = False
                if locked and locked != top_name:
                    # Keep locked identity unless a *different* confirmed identity reaches lock_votes
                    if is_confirmed(top_name) and top_count >= self.lock_votes:
                        tr["locked_name"] = top_name
                    else:
                        top_name = locked
                elif not locked and is_confirmed(top_name):
                    if top_count >= self.lock_votes:
                        tr["locked_name"] = top_name
                    else:
                        verifying = True

                matching_votes = [v for v in tr["votes"] if v[1] == top_name] or list(tr["votes"])
                chosen = matching_votes[-1]
                avg_conf = sum(v[4] for v in matching_votes) / max(1, len(matching_votes))

                out = dict(det)
                out["track_id"] = best_tid
                out["box"] = sbox
                out["consensus"] = f"{top_count}/{self.lock_votes}"
                if verifying:
                    out["status"] = "Verifying"
                    out["entity_id"] = "VERIFYING"
                    out["name"] = "Verifying"
                elif is_confirmed(top_name) and (tr.get("locked_name") == top_name or top_count >= self.lock_votes):
                    out["status"] = "Identified"
                    out["entity_id"] = chosen[0]
                    out["name"] = chosen[1]
                else:
                    out["status"] = "Unknown"
                    out["entity_id"] = chosen[0] if chosen[0] else "UNKNOWN"
                    out["name"] = "Unknown"
                out["category_key"] = chosen[2]
                out["role_or_subcategory"] = chosen[3]
                out["confidence"] = round(avg_conf, 4)
                if chosen[5]:
                    out["ref_image"] = chosen[5]
                smoothed.append(out)
            return smoothed


class UniversalGallery:
    """SQLite WAL universal profile gallery, multi-pose embedding matcher & deduplicated logger."""

    def __init__(self, workspace_dir: str) -> None:
        self.workspace_dir = Path(workspace_dir).resolve()
        self.db_path = self.workspace_dir / "universal_gallery.db"
        self.refs_dir = self.workspace_dir / "gallery_refs"
        self.crops_dir = self.workspace_dir / "detection_crops"
        self.refs_dir.mkdir(parents=True, exist_ok=True)
        self.crops_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.Lock()
        self._dedup_cache: dict[str, float] = {}
        self._face_engine = InsightFaceEngine(model_name="buffalo_l", det_size=(640, 640))
        self._insight_app: Any = self._face_engine.app
        self._haar_cascade: Any = None
        self._faiss_mod: Any = None
        self._vector_index = ScalableVectorIndex(hnsw_threshold=500)
        self._init_engines()
        self._init_db()
        self.rebuild_vector_index()

    def _init_engines(self) -> None:
        self._insight_app = self._face_engine.app

        try:
            import cv2  # type: ignore

            haar_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
            if haar_path.is_file():
                self._haar_cascade = cv2.CascadeClassifier(str(haar_path))
        except Exception:
            self._haar_cascade = None

        try:
            import faiss  # type: ignore

            self._faiss_mod = faiss
        except Exception:
            self._faiss_mod = None

    @contextlib.contextmanager
    def _conn(self):
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS entities (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    entity_id TEXT UNIQUE NOT NULL,
                    full_name TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'person',
                    role_or_subcategory TEXT NOT NULL DEFAULT '',
                    department_or_branch TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'active',
                    notes TEXT NOT NULL DEFAULT '',
                    primary_image TEXT NOT NULL DEFAULT '',
                    pose_count INTEGER NOT NULL DEFAULT 0,
                    embedding_json TEXT NOT NULL DEFAULT '[]',
                    pose_embeddings_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS entity_images (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    entity_id TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    pose TEXT NOT NULL DEFAULT 'front',
                    expression TEXT NOT NULL DEFAULT 'neutral',
                    environment TEXT NOT NULL DEFAULT 'unknown',
                    embedding_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS detection_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    camera_name TEXT NOT NULL,
                    camera_type TEXT NOT NULL DEFAULT 'live',
                    category TEXT NOT NULL,
                    entity_id TEXT NOT NULL DEFAULT 'UNKNOWN',
                    name TEXT NOT NULL,
                    role_or_subcategory TEXT NOT NULL DEFAULT '',
                    confidence REAL NOT NULL DEFAULT 0.0,
                    source TEXT NOT NULL DEFAULT 'universal_engine',
                    quality_badge TEXT NOT NULL DEFAULT 'HD',
                    crop_path TEXT NOT NULL DEFAULT '',
                    ref_image_path TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS indexed_files (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    filename TEXT NOT NULL,
                    file_type TEXT NOT NULL,
                    extension TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    sha256 TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL,
                    summary TEXT NOT NULL DEFAULT '',
                    extracted_text TEXT NOT NULL DEFAULT '',
                    items_count INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS active_learning_queue (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    camera_name TEXT NOT NULL DEFAULT 'Live Camera',
                    predicted_label TEXT NOT NULL,
                    confidence REAL NOT NULL DEFAULT 0.0,
                    bbox_json TEXT NOT NULL DEFAULT '[]',
                    crop_base64 TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    verified_label TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS watch_targets (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    target_id TEXT UNIQUE NOT NULL,
                    label TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    embedding_json TEXT NOT NULL DEFAULT '[]',
                    thumb_base64 TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                """
            )
            try:
                conn.execute("ALTER TABLE entities ADD COLUMN consent_given INTEGER NOT NULL DEFAULT 1")
            except Exception:
                pass
            try:
                conn.execute(
                    """
                    CREATE VIRTUAL TABLE IF NOT EXISTS indexed_files_fts
                    USING fts5(filename, summary, extracted_text, content='indexed_files', content_rowid='id');
                    """
                )
            except Exception:
                pass

    def set_consent(self, entity_id: str, consent_given: bool) -> dict[str, Any]:
        eid = _safe_slug(entity_id)
        with self._conn() as conn:
            cur = conn.execute(
                "UPDATE entities SET consent_given = ?, updated_at = ? WHERE entity_id = ?",
                (1 if consent_given else 0, _now_iso(), eid),
            )
        return {"ok": cur.rowcount > 0, "entity_id": eid, "consent_given": consent_given}

    def check_photo_quality(self, img: Any) -> dict[str, Any]:
        """Checks photo quality for enrolment: blur, brightness, and InsightFace face count."""
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        if img is None or getattr(img, "size", 0) == 0:
            return {"ok": False, "issues": ["Image could not be decoded."], "blur_score": 0.0, "brightness": 0.0, "face_count": 0}
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        brightness = float(np.mean(gray))
        faces = self._face_engine.detect_and_embed_all(img, multiscale=False) if self._face_engine.ready else []
        face_count = len(faces)
        issues: list[str] = []
        if blur_score < 40.0:
            issues.append(f"Photo is too blurry (sharpness {blur_score:.1f} < 40). Retake in focus.")
        if brightness < 38.0:
            issues.append(f"Photo is too dark (brightness {brightness:.1f} < 38). Move to better lighting.")
        if self._face_engine.ready and face_count == 0:
            issues.append("No face detected. Face the camera clearly with unobstructed lighting.")
        elif face_count > 1:
            issues.append(f"Multiple faces ({face_count}) detected. Enrolment photos should show one person.")
        return {
            "ok": len(issues) == 0,
            "issues": issues,
            "blur_score": round(blur_score, 1),
            "brightness": round(brightness, 1),
            "face_count": face_count,
            "det_score": faces[0]["det_score"] if faces else 0.0,
        }

    def search_indexed_fts(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        clean = re.sub(r"[^a-zA-Z0-9 _-]", " ", query or "").strip()
        if not clean:
            return self.list_indexed_files(limit=limit)
        with self._conn() as conn:
            try:
                rows = conn.execute(
                    """
                    SELECT f.id, f.filename, f.file_type, f.extension, f.status, f.summary, f.created_at, bm25(indexed_files_fts) AS rank
                    FROM indexed_files_fts
                    JOIN indexed_files f ON f.id = indexed_files_fts.rowid
                    WHERE indexed_files_fts MATCH ?
                    ORDER BY rank LIMIT ?
                    """,
                    (clean, max(1, min(limit, 50))),
                ).fetchall()
                return [dict(r) for r in rows]
            except Exception:
                return self.list_indexed_files(search=clean, limit=limit)

    def rebuild_vector_index(self) -> dict[str, Any]:
        items: list[tuple[str, list[float]]] = []
        with self._conn() as conn:
            rows = conn.execute("SELECT entity_id, embedding_json, pose_embeddings_json FROM entities WHERE status = 'active'").fetchall()
        for r in rows:
            eid = str(r["entity_id"])
            try:
                avg = json.loads(r["embedding_json"] or "[]")
                if avg:
                    items.append((eid, avg))
                for pe in json.loads(r["pose_embeddings_json"] or "[]"):
                    if pe:
                        items.append((eid, pe))
            except Exception:
                continue
        return self._vector_index.rebuild(items)

    def enqueue_uncertain_sample(
        self,
        camera_name: str,
        predicted_label: str,
        confidence: float,
        bbox: list[float] | None = None,
        crop_base64: str = "",
    ) -> int:
        with self._conn() as conn:
            # Cap queue at 250 pending items to prevent unbounded DB growth
            cnt = conn.execute("SELECT COUNT(*) FROM active_learning_queue WHERE status = 'PENDING'").fetchone()[0]
            if cnt >= 250:
                return 0
            cur = conn.execute(
                """
                INSERT INTO active_learning_queue (camera_name, predicted_label, confidence, bbox_json, crop_base64, status, created_at)
                VALUES (?, ?, ?, ?, ?, 'PENDING', ?)
                """,
                (camera_name, predicted_label, round(float(confidence), 4), json.dumps(bbox or []), crop_base64[:220000], _now_iso()),
            )
            return int(cur.lastrowid or 0)

    def list_uncertain_samples(self, status: str = "PENDING", limit: int = 50) -> list[dict[str, Any]]:
        with self._conn() as conn:
            if status.upper() == "ALL":
                rows = conn.execute("SELECT * FROM active_learning_queue ORDER BY id DESC LIMIT ?", (max(1, min(limit, 200)),)).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM active_learning_queue WHERE UPPER(status) = UPPER(?) ORDER BY id DESC LIMIT ?",
                    (status, max(1, min(limit, 200))),
                ).fetchall()
        return [dict(r) for r in rows]

    def resolve_uncertain_sample(self, item_id: int, action: str = "verify", verified_label: str = "") -> dict[str, Any]:
        norm = "VERIFIED" if action.lower() in ("verify", "approve", "verified") else "DISMISSED"
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM active_learning_queue WHERE id = ?", (int(item_id),)).fetchone()
            if not row:
                return {"ok": False, "error": "Item not found"}
            final_lbl = verified_label.strip() or str(row["predicted_label"])
            conn.execute(
                "UPDATE active_learning_queue SET status = ?, verified_label = ? WHERE id = ?",
                (norm, final_lbl, int(item_id)),
            )
        return {"ok": True, "id": int(item_id), "status": norm, "verified_label": final_lbl}

    def engine_info(self) -> dict[str, Any]:
        vstats = self._vector_index.stats()
        fstatus = self._face_engine.status()
        return {
            "face_engine": fstatus["engine"],
            "face_engine_ready": fstatus["ready"],
            "face_embedding_dim": fstatus["embedding_dim"] or 192,
            "face_load_error": fstatus["load_error"],
            "default_similarity_threshold": 0.36 if fstatus["ready"] else 0.72,
            "vector_index": f"{vstats['index_type']} ({vstats['count']} vectors)",
            "vector_index_stats": vstats,
            "db_path": str(self.db_path),
        }

    def recognize_frame(
        self,
        img: Any,
        threshold: float | None = None,
        multiscale: bool = True,
        include_crops: bool = True,
        include_demographics: bool = True,
        camera_key: str | None = None,
    ) -> dict[str, Any]:
        """
        Detects EVERY face in `img` separately and matches each against the gallery.
        Returns honest match %, raw cosine similarity, entity_id, name, and bbox per person.
        """
        import base64 as _b64
        import cv2  # type: ignore

        if img is None or getattr(img, "size", 0) == 0:
            return {"ok": False, "error": "Empty or unreadable image.", "faces": [], "engine": self._face_engine.backend_name}

        h, w = img.shape[:2]
        eff_threshold = float(threshold if threshold is not None else (0.36 if self._face_engine.ready else 0.72))
        if self._face_engine.ready and eff_threshold >= 0.70:
            # Guard against legacy histogram threshold silencing real ArcFace matches
            eff_threshold = 0.36

        with self._conn() as conn:
            try:
                rows = conn.execute("SELECT * FROM entities WHERE status = 'active' AND COALESCE(consent_given, 1) = 1").fetchall()
            except Exception:
                rows = conn.execute("SELECT * FROM entities WHERE status = 'active'").fetchall()

        gallery_entries: list[tuple[sqlite3.Row, list[list[float]]]] = []
        target_dim = 512 if self._face_engine.ready else 192
        for r in rows:
            vecs: list[list[float]] = []
            try:
                avg = json.loads(r["embedding_json"] or "[]")
                if avg and len(avg) == target_dim:
                    vecs.append(avg)
                for pe in json.loads(r["pose_embeddings_json"] or "[]"):
                    if pe and len(pe) == target_dim:
                        vecs.append(pe)
            except Exception:
                continue
            if vecs:
                gallery_entries.append((r, vecs))

        # Detect all faces (InsightFace multi-scale or Haar fallback)
        detected_faces: list[dict[str, Any]] = []
        if self._face_engine.ready:
            detected_faces = self._face_engine.detect_and_embed_all(img, multiscale=multiscale, camera_key=camera_key)
        else:
            for fb in self.detect_face_boxes(img):
                x1, y1, x2, y2 = [max(0, int(round(v))) for v in fb]
                x2, y2 = min(w, x2), min(h, y2)
                if x2 <= x1 + 4 or y2 <= y1 + 4:
                    continue
                crop = img[y1:y2, x1:x2]
                emb = self.extract_embedding(crop)
                detected_faces.append({"box": [float(x1), float(y1), float(x2), float(y2)], "det_score": 0.75, "embedding": emb})

        out_faces: list[dict[str, Any]] = []
        for idx, df in enumerate(detected_faces):
            box = df["box"]
            emb = df.get("embedding") or []
            best_score = -1.0
            second_score = -1.0
            best_row: sqlite3.Row | None = None

            if emb and gallery_entries:
                scored: list[tuple[float, sqlite3.Row]] = []
                for r, vecs in gallery_entries:
                    mx = max(_cosine_sim(emb, v) for v in vecs)
                    scored.append((mx, r))
                scored.sort(key=lambda t: t[0], reverse=True)
                best_score, best_row = scored[0]
                if len(scored) > 1:
                    second_score = scored[1][0]

            identified = best_row is not None and best_score >= eff_threshold
            entity_id = str(best_row["entity_id"]) if identified and best_row else "UNKNOWN"
            name = str(best_row["full_name"]) if identified and best_row else "Unknown"
            role = str(best_row["role_or_subcategory"]) if identified and best_row else ""
            ref_url = f"/api/universal/gallery/ref/{best_row['primary_image']}" if identified and best_row and best_row["primary_image"] else ""
            match_pct = round(max(0.0, min(100.0, best_score * 100.0)), 1) if best_score > 0 else 0.0

            crop_b64 = ""
            if include_crops:
                x1, y1, x2, y2 = [max(0, int(round(v))) for v in box]
                x2, y2 = min(w, x2), min(h, y2)
                if x2 > x1 + 2 and y2 > y1 + 2:
                    crop = img[y1:y2, x1:x2]
                    crop_up, _ = upscale_small_crop(crop, min_dim=112, trigger_below=64)
                    ok_enc, buf = cv2.imencode(".jpg", crop_up, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
                    if ok_enc:
                        crop_b64 = "data:image/jpeg;base64," + _b64.b64encode(buf.tobytes()).decode("ascii")

            demo = df.get("demographics") if include_demographics else {"enabled": False, "category": "", "label": ""}
            if include_demographics and not demo:
                demo = {"enabled": True, "category": "Not sure", "estimated_age": None, "estimated_age_range": "Not sure", "confidence_pct": 0.0, "below_threshold": True, "label": "Not sure"}

            out_faces.append({
                "index": idx,
                "entity_id": entity_id,
                "name": name,
                "role_or_subcategory": role,
                "status": "Identified" if identified else "Unknown",
                "similarity": round(max(0.0, float(best_score)), 4),
                "second_similarity": round(max(0.0, float(second_score)), 4),
                "match_pct": match_pct,
                "det_score": float(df.get("det_score", 0.0)),
                "demographics": demo,
                "box": [round(float(v), 1) for v in box],
                "bbox_norm": [
                    round(box[0] / max(1, w), 4),
                    round(box[1] / max(1, h), 4),
                    round(box[2] / max(1, w), 4),
                    round(box[3] / max(1, h), 4),
                ],
                "ref_image": ref_url,
                "crop_base64": crop_b64,
            })

        return {
            "ok": True,
            "engine": self._face_engine.backend_name,
            "engine_ready": self._face_engine.ready,
            "embedding_dim": target_dim,
            "threshold_used": eff_threshold,
            "enrolled_with_matching_dim": len(gallery_entries),
            "image_size": {"width": w, "height": h},
            "faces_detected": len(out_faces),
            "faces_identified": sum(1 for f in out_faces if f["status"] == "Identified"),
            "faces": out_faces,
        }

    def sync_dataset_directories(self, roots: list[Path], force_reindex: bool = False) -> dict[str, Any]:
        """
        Scans dataset directories named `<ID>_<Full_Name>/` (plus `gallery_refs/<ID>/`)
        and indexes/re-indexes every photo with the active face engine (512-D InsightFace when ready).
        """
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        img_exts = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
        enrolled_people: list[dict[str, Any]] = []
        skipped_folders: list[str] = []
        total_photos = 0
        faces_embedded = 0
        target_dim = 512 if self._face_engine.ready else 192

        for root in roots:
            if not root.exists() or not root.is_dir():
                continue
            for sub in sorted(root.iterdir()):
                if not sub.is_dir():
                    continue
                if "group_detection" in sub.name.lower() or sub.name.startswith("."):
                    skipped_folders.append(str(sub.name))
                    continue

                photo_files = sorted(p for p in sub.rglob("*") if p.is_file() and p.suffix.lower() in img_exts)
                if not photo_files:
                    continue

                eid, full_name = parse_id_and_name(sub.name, photo_files[0].name)
                eid_slug = _safe_slug(eid)

                if not force_reindex:
                    with self._conn() as conn:
                        existing = conn.execute("SELECT embedding_json FROM entities WHERE entity_id = ?", (eid_slug,)).fetchone()
                        if existing:
                            try:
                                ev = json.loads(existing["embedding_json"] or "[]")
                                if len(ev) == target_dim:
                                    continue
                            except Exception:
                                pass

                # Compute embeddings directly from each photo using InsightFace (primary face)
                pose_embs: list[list[float]] = []
                primary_rel = ""
                entity_dir = self.refs_dir / eid_slug
                entity_dir.mkdir(parents=True, exist_ok=True)
                now = _now_iso()

                with self._lock, self._conn() as conn:
                    if force_reindex:
                        conn.execute("DELETE FROM entity_images WHERE entity_id = ?", (eid_slug,))
                    for pf in photo_files:
                        total_photos += 1
                        raw = pf.read_bytes()
                        arr = np.frombuffer(raw, dtype=np.uint8)
                        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                        if img is None:
                            continue

                        emb: list[float] = []
                        if self._face_engine.ready:
                            emb, _, _ = self._face_engine.embed_primary_face(img)
                        else:
                            emb = self.extract_embedding(img)

                        safe_fname = _safe_slug(pf.stem) + pf.suffix.lower()
                        dest = entity_dir / safe_fname
                        if pf.resolve() != dest.resolve():
                            dest.write_bytes(raw)
                        rel_ref = f"{eid_slug}/{safe_fname}"
                        if not primary_rel:
                            primary_rel = rel_ref
                        if emb and len(emb) == target_dim:
                            pose_embs.append(emb)
                            faces_embedded += 1

                        conn.execute(
                            """
                            INSERT INTO entity_images (entity_id, file_path, pose, expression, environment, embedding_json, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            (eid_slug, rel_ref, "dataset", "neutral", "dataset", json.dumps(emb), now),
                        )

                    avg_emb: list[float] = []
                    if pose_embs:
                        avg = [sum(v[i] for v in pose_embs) / len(pose_embs) for i in range(target_dim)]
                        norm = math.sqrt(sum(x * x for x in avg))
                        avg_emb = [round(x / norm, 6) for x in avg] if norm > 1e-8 else avg

                    existing = conn.execute("SELECT id, full_name FROM entities WHERE entity_id = ?", (eid_slug,)).fetchone()
                    final_name = full_name if (full_name and full_name != eid_slug) else (existing["full_name"] if existing else eid_slug)
                    if existing:
                        conn.execute(
                            """
                            UPDATE entities SET
                                full_name = ?, primary_image = ?, pose_count = ?,
                                embedding_json = ?, pose_embeddings_json = ?, updated_at = ?
                            WHERE entity_id = ?
                            """,
                            (final_name, primary_rel, len(pose_embs), json.dumps(avg_emb), json.dumps(pose_embs[-32:]), now, eid_slug),
                        )
                    else:
                        conn.execute(
                            """
                            INSERT INTO entities (
                                entity_id, full_name, category, role_or_subcategory, department_or_branch,
                                status, notes, primary_image, pose_count, embedding_json, pose_embeddings_json,
                                created_at, updated_at
                            ) VALUES (?, ?, 'person', 'Student', 'Dataset', 'active', ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (eid_slug, final_name, f"Auto-loaded from {sub.name}", primary_rel, len(pose_embs), json.dumps(avg_emb), json.dumps(pose_embs[-32:]), now, now),
                        )
                enrolled_people.append({
                    "entity_id": eid_slug,
                    "full_name": final_name,
                    "photos_found": len(photo_files),
                    "faces_embedded": len(pose_embs),
                    "embedding_dim": target_dim if pose_embs else 0,
                })

        idx_stats = self.rebuild_vector_index()
        return {
            "ok": True,
            "engine": self._face_engine.backend_name,
            "embedding_dim": target_dim,
            "people_processed": len(enrolled_people),
            "total_photos": total_photos,
            "faces_embedded": faces_embedded,
            "skipped_folders": skipped_folders,
            "enrolled": enrolled_people,
            "vector_index": idx_stats,
        }

    def import_zip_path(self, zip_path: Path, default_category: str = "person", default_role: str = "Student") -> dict[str, Any]:
        """Imports a dataset ZIP directly from disk (supports large archives without RAM base64 bloat)."""
        data = zip_path.read_bytes()
        return self.import_zip_dataset(data, default_category=default_category, default_role=default_role)

    def extract_embedding(self, img: Any) -> list[float]:
        """Extracts L2-normalized ArcFace embedding (if available) or 192-D multi-zone visual descriptor."""
        if img is None or getattr(img, "size", 0) == 0:
            return []

        work, _ = upscale_small_crop(img, min_dim=96, trigger_below=60)

        if self._insight_app is not None:
            try:
                faces = self._insight_app.get(work)
                if faces:
                    vec = faces[0].normed_embedding.tolist()
                    return [round(float(v), 6) for v in vec]
            except Exception:
                pass

        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            resized = cv2.resize(work, (96, 96))
            hsv = cv2.cvtColor(resized, cv2.COLOR_BGR2HSV)
            gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)

            # 1) Global HSV histograms (32 + 16 + 16 = 64 dims)
            h_hist = cv2.calcHist([hsv], [0], None, [32], [0, 180]).flatten()
            s_hist = cv2.calcHist([hsv], [1], None, [16], [0, 256]).flatten()
            v_hist = cv2.calcHist([hsv], [2], None, [16], [0, 256]).flatten()
            global_hsv = np.concatenate([h_hist, s_hist, v_hist])
            global_hsv = global_hsv / (np.linalg.norm(global_hsv) + 1e-8)

            # 2) 4x4 grid HSV mean/std (16 cells x 4 = 64 dims)
            grid_feats = []
            for gy in range(4):
                for gx in range(4):
                    cell = hsv[gy * 24 : (gy + 1) * 24, gx * 24 : (gx + 1) * 24]
                    grid_feats.extend([
                        float(np.mean(cell[:, :, 0])) / 180.0,
                        float(np.mean(cell[:, :, 1])) / 255.0,
                        float(np.mean(cell[:, :, 2])) / 255.0,
                        float(np.std(cell[:, :, 2])) / 128.0,
                    ])
            grid_vec = np.array(grid_feats, dtype=np.float32)
            grid_vec = grid_vec / (np.linalg.norm(grid_vec) + 1e-8)

            # 3) Edge orientation histogram on 2x2 quadrants (4 x 16 = 64 dims)
            gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
            gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
            mag, ang = cv2.cartToPolar(gx, gy, angleInDegrees=True)
            grad_parts = []
            for qy in range(2):
                for qx in range(2):
                    m_q = mag[qy * 48 : (qy + 1) * 48, qx * 48 : (qx + 1) * 48]
                    a_q = ang[qy * 48 : (qy + 1) * 48, qx * 48 : (qx + 1) * 48]
                    hist, _ = np.histogram(a_q, bins=16, range=(0, 360), weights=m_q)
                    grad_parts.append(hist)
            grad_vec = np.concatenate(grad_parts).astype(np.float32)
            grad_vec = grad_vec / (np.linalg.norm(grad_vec) + 1e-8)

            full = np.concatenate([global_hsv, grid_vec, grad_vec]).astype(np.float32)
            full = full / (np.linalg.norm(full) + 1e-8)
            return [round(float(v), 6) for v in full.tolist()]
        except Exception:
            return []

    def detect_face_boxes(self, img: Any) -> list[list[float]]:
        """Detects face bounding boxes using InsightFace or OpenCV Haar Cascade fallback."""
        if img is None or getattr(img, "size", 0) == 0:
            return []
        if self._insight_app is not None:
            try:
                faces = self._insight_app.get(img)
                if faces:
                    return [[round(float(v), 1) for v in f.bbox.tolist()] for f in faces]
            except Exception:
                pass
        if self._haar_cascade is not None:
            try:
                import cv2  # type: ignore

                gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
                rects = self._haar_cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(32, 32))
                return [[float(x), float(y), float(x + w), float(y + h)] for (x, y, w, h) in rects]
            except Exception:
                pass
        return []

    def upsert_entity(
        self,
        entity_id: str,
        full_name: str,
        category: str = "person",
        role_or_subcategory: str = "",
        department_or_branch: str = "",
        status: str = "active",
        notes: str = "",
        image_bytes_list: list[tuple[bytes, str, str, str, str]] | None = None,
    ) -> dict[str, Any]:
        """
        Creates or updates an entity and optionally attaches one or more images:
        image_bytes_list entries: (bytes, original_filename, pose, expression, environment).
        """
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        eid = _safe_slug(entity_id)
        now = _now_iso()
        entity_dir = self.refs_dir / eid
        entity_dir.mkdir(parents=True, exist_ok=True)

        with self._lock, self._conn() as conn:
            existing = conn.execute("SELECT * FROM entities WHERE entity_id = ?", (eid,)).fetchone()
            primary_img = existing["primary_image"] if existing else ""
            pose_embs: list[list[float]] = json.loads(existing["pose_embeddings_json"]) if existing else []

            if image_bytes_list:
                for idx, (raw, orig_name, pose, expr, env) in enumerate(image_bytes_list):
                    if not raw:
                        continue
                    arr = np.frombuffer(raw, dtype=np.uint8)
                    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                    if img is None or getattr(img, "size", 0) == 0:
                        print(f"[GALLERY WARN] Skipping invalid/corrupt image for {eid}: {orig_name}")
                        continue
                    ext = Path(orig_name).suffix.lower()
                    if ext not in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
                        ext = ".jpg"
                    safe_stem = _safe_slug(Path(orig_name).stem or f"pose_{idx}")
                    safe_fname = f"{safe_stem}{ext}"
                    dest = entity_dir / safe_fname
                    if dest.exists():
                        safe_fname = f"{safe_stem}_{int(time.time() * 1000) % 100000}_{idx}{ext}"
                        dest = entity_dir / safe_fname
                    dest.write_bytes(raw)

                    emb = self.extract_embedding(img)
                    rel_ref = f"{eid}/{safe_fname}"
                    if not primary_img or not (self.refs_dir / primary_img).is_file():
                        primary_img = rel_ref
                    if emb:
                        pose_embs.append(emb)

                    conn.execute(
                        """
                        INSERT INTO entity_images (entity_id, file_path, pose, expression, environment, embedding_json, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                        (eid, rel_ref, pose or "front", expr or "neutral", env or "unknown", json.dumps(emb), now),
                    )

            avg_emb: list[float] = []
            if pose_embs:
                dim = len(pose_embs[0])
                same_dim = [v for v in pose_embs if len(v) == dim]
                if same_dim:
                    avg = [sum(v[i] for v in same_dim) / len(same_dim) for i in range(dim)]
                    norm = math.sqrt(sum(x * x for x in avg))
                    avg_emb = [round(x / norm, 6) for x in avg] if norm > 1e-8 else avg

            pose_count = conn.execute("SELECT COUNT(*) FROM entity_images WHERE entity_id = ?", (eid,)).fetchone()[0]

            if existing:
                conn.execute(
                    """
                    UPDATE entities SET
                        full_name = ?, category = ?, role_or_subcategory = ?, department_or_branch = ?,
                        status = ?, notes = ?, primary_image = ?, pose_count = ?,
                        embedding_json = ?, pose_embeddings_json = ?, updated_at = ?
                    WHERE entity_id = ?
                    """,
                    (
                        full_name or existing["full_name"],
                        category or existing["category"],
                        role_or_subcategory if role_or_subcategory != "" else existing["role_or_subcategory"],
                        department_or_branch if department_or_branch != "" else existing["department_or_branch"],
                        status or existing["status"],
                        notes if notes != "" else existing["notes"],
                        primary_img,
                        int(pose_count),
                        json.dumps(avg_emb),
                        json.dumps(pose_embs[-24:]),
                        now,
                        eid,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO entities (
                        entity_id, full_name, category, role_or_subcategory, department_or_branch,
                        status, notes, primary_image, pose_count, embedding_json, pose_embeddings_json,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        eid,
                        full_name or eid,
                        category or "person",
                        role_or_subcategory,
                        department_or_branch,
                        status or "active",
                        notes,
                        primary_img,
                        int(pose_count),
                        json.dumps(avg_emb),
                        json.dumps(pose_embs[-24:]),
                        now,
                        now,
                    ),
                )

            row = conn.execute("SELECT * FROM entities WHERE entity_id = ?", (eid,)).fetchone()
            ent = self._row_to_entity(row)
        self.rebuild_vector_index()
        return ent

    def _row_to_entity(self, row: sqlite3.Row) -> dict[str, Any]:
        primary = row["primary_image"] or ""
        return {
            "id": row["id"],
            "entity_id": row["entity_id"],
            "full_name": row["full_name"],
            "category": row["category"],
            "role_or_subcategory": row["role_or_subcategory"],
            "department_or_branch": row["department_or_branch"],
            "status": row["status"],
            "notes": row["notes"],
            "primary_image": primary,
            "ref_url": f"/api/universal/gallery/ref/{primary}" if primary else "",
            "pose_count": row["pose_count"],
            "has_embedding": bool(row["embedding_json"] and row["embedding_json"] != "[]"),
            "consent_given": bool(row["consent_given"]) if "consent_given" in row.keys() else True,
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_entities(self, search: str = "", category: str = "") -> list[dict[str, Any]]:
        with self._conn() as conn:
            sql = "SELECT * FROM entities WHERE 1=1"
            params: list[Any] = []
            if category and category.lower() != "all":
                sql += " AND LOWER(category) = LOWER(?)"
                params.append(category)
            if search.strip():
                like = f"%{search.strip()}%"
                sql += " AND (full_name LIKE ? OR entity_id LIKE ? OR role_or_subcategory LIKE ? OR department_or_branch LIKE ?)"
                params.extend([like, like, like, like])
            sql += " ORDER BY updated_at DESC"
            return [self._row_to_entity(r) for r in conn.execute(sql, params).fetchall()]

    def delete_entity(self, entity_id: str) -> bool:
        eid = _safe_slug(entity_id)
        with self._lock, self._conn() as conn:
            conn.execute("DELETE FROM entity_images WHERE entity_id = ?", (eid,))
            cur = conn.execute("DELETE FROM entities WHERE entity_id = ?", (eid,))
            deleted = cur.rowcount > 0
        if deleted:
            self.rebuild_vector_index()
        return deleted

    def extract_upper_region_embedding(self, img: Any) -> list[float]:
        """Extract embedding from the upper 55% of a crop for occlusion-resistant face matching."""
        if img is None or getattr(img, "size", 0) == 0:
            return []
        h = int(img.shape[0])
        if h < 12:
            return []
        upper_h = max(8, int(round(h * 0.55)))
        return self.extract_embedding(img[:upper_h, :])

    def match_crop(
        self,
        crop: Any,
        threshold: float = 0.72,
        category_filter: str | None = None,
        margin_gap: float = 0.04,
    ) -> dict[str, Any] | None:
        """Matches a face or object crop against the gallery with upper-face occlusion fallback
        and top-1 vs top-2 margin-gap ambiguity rejection.
        """
        probe_full = self.extract_embedding(crop)
        if not probe_full:
            return None
        probe_upper = self.extract_upper_region_embedding(crop)

        with self._conn() as conn:
            sql = "SELECT * FROM entities WHERE status = 'active'"
            params: list[Any] = []
            if category_filter:
                sql += " AND LOWER(category) = LOWER(?)"
                params.append(category_filter)
            rows = conn.execute(sql, params).fetchall()

        scored: list[tuple[float, sqlite3.Row, bool]] = []
        for r in rows:
            avg_emb = json.loads(r["embedding_json"] or "[]")
            best_full = _cosine_sim(probe_full, avg_emb) if avg_emb else 0.0
            best_upper = _cosine_sim(probe_upper, avg_emb) if (probe_upper and avg_emb) else 0.0
            for pe in json.loads(r["pose_embeddings_json"] or "[]"):
                ps = _cosine_sim(probe_full, pe)
                if ps > best_full:
                    best_full = ps
                if probe_upper:
                    us = _cosine_sim(probe_upper, pe)
                    if us > best_upper:
                        best_upper = us
            used_upper = (0.96 * best_upper) > best_full
            score = max(best_full, 0.96 * best_upper)
            scored.append((score, r, used_upper))

        if not scored:
            return None
        scored.sort(key=lambda item: item[0], reverse=True)
        top1_score, top1_row, used_upper = scored[0]
        if top1_score < threshold:
            return None

        top1_eid = str(top1_row["entity_id"])
        top2_score = 0.0
        for sc, r, _ in scored[1:]:
            if str(r["entity_id"]) != top1_eid:
                top2_score = sc
                break

        gap = top1_score - top2_score
        if top2_score > 0.0 and gap < max(0.0, float(margin_gap)):
            return {
                "ambiguous": True,
                "entity_id": "VERIFYING",
                "full_name": "Unknown / Verifying...",
                "category": "unknown",
                "role_or_subcategory": "Ambiguous Match",
                "ref_url": "",
                "similarity": round(float(top1_score), 4),
                "margin_gap": round(float(gap), 4),
                "used_upper_face": used_upper,
            }

        info = self._row_to_entity(top1_row)
        info["ambiguous"] = False
        info["similarity"] = round(float(top1_score), 4)
        info["margin_gap"] = round(float(gap), 4)
        info["used_upper_face"] = used_upper
        return info

    def import_zip_dataset(self, zip_bytes: bytes, default_category: str = "person", default_role: str = "Student") -> dict[str, Any]:
        """
        Imports `<ID>_<Full_Name>/` dataset ZIPs containing pose images + `labels.csv` / `metadata.json`
        AND annotated group detection ZIPs (`detections.csv` / `detections.json`).
        """
        max_bytes = 500 * 1024 * 1024
        enrolled: list[dict[str, Any]] = []
        group_manifests: list[dict[str, Any]] = []

        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            names = [n for n in zf.namelist() if not n.startswith("__MACOSX/") and not n.endswith("/")]
            # Group by top-level folder
            by_folder: dict[str, list[str]] = collections.defaultdict(list)
            for name in names:
                if ".." in name or name.startswith(("/", "\\")):
                    continue
                info = zf.getinfo(name)
                if info.file_size > max_bytes:
                    continue
                parts = name.split("/")
                folder = parts[0] if len(parts) > 1 else ""
                by_folder[folder].append(name)

            for folder, files in by_folder.items():
                meta_info: dict[str, Any] = {}
                label_rows: dict[str, dict[str, str]] = {}
                det_manifest: dict[str, Any] | None = None

                for fn in files:
                    base = Path(fn).name.lower()
                    if base == "metadata.json":
                        try:
                            meta_info = json.loads(zf.read(fn).decode("utf-8", errors="ignore"))
                        except Exception:
                            meta_info = {}
                    elif base == "labels.csv":
                        try:
                            text = zf.read(fn).decode("utf-8", errors="ignore")
                            for row in csv.DictReader(io.StringIO(text)):
                                fname = (row.get("filename") or "").strip()
                                if fname:
                                    label_rows[fname] = {k.strip(): (v or "").strip() for k, v in row.items() if k}
                        except Exception:
                            pass
                    elif base == "detections.json":
                        try:
                            det_manifest = json.loads(zf.read(fn).decode("utf-8", errors="ignore"))
                        except Exception:
                            det_manifest = None

                if det_manifest is not None:
                    group_manifests.append(
                        {
                            "folder": folder,
                            "image_filename": det_manifest.get("image_filename", ""),
                            "total_detected": det_manifest.get("total_detected", len(det_manifest.get("detections", []))),
                            "detections": det_manifest.get("detections", []),
                        }
                    )
                    continue

                # Parse `<ID>_<Full_Name>` folder name as fallback
                eid = str(meta_info.get("sap_id") or meta_info.get("person_id") or meta_info.get("entity_id") or "").strip()
                fname_full = str(meta_info.get("person_name") or meta_info.get("full_name") or meta_info.get("name") or "").strip()
                if not eid or not fname_full:
                    m = re.match(r"^(\d+)_(.+)$", folder)
                    if m:
                        eid = eid or m.group(1)
                        fname_full = fname_full or m.group(2).replace("_", " ").strip()
                    elif folder:
                        eid = eid or _safe_slug(folder)
                        fname_full = fname_full or folder.replace("_", " ").strip()

                meta_img_map = {
                    str(im.get("filename", "")): im for im in (meta_info.get("images") or []) if isinstance(im, dict)
                }

                img_payloads: list[tuple[bytes, str, str, str, str]] = []
                for fn in files:
                    ext = Path(fn).suffix.lower()
                    if ext not in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
                        continue
                    bname = Path(fn).name
                    lrow = label_rows.get(bname, {})
                    mi = meta_img_map.get(bname, {})
                    if not eid and lrow.get("sap_id"):
                        eid = lrow["sap_id"]
                    if not fname_full and lrow.get("name"):
                        fname_full = lrow["name"]
                    pose = lrow.get("pose") or str(mi.get("pose") or "front")
                    expr = lrow.get("expression") or str(mi.get("expression") or "neutral")
                    env = lrow.get("environment") or str(mi.get("environment") or "indoor")
                    img_payloads.append((zf.read(fn), bname, pose, expr, env))

                if img_payloads and (eid or fname_full):
                    entity = self.upsert_entity(
                        entity_id=eid or _safe_slug(fname_full),
                        full_name=fname_full or eid,
                        category=default_category,
                        role_or_subcategory=str(meta_info.get("role") or default_role),
                        department_or_branch=str(meta_info.get("department") or "Enrolled Dataset"),
                        notes=f"Auto-imported from {folder or 'dataset.zip'} ({len(img_payloads)} pose images)",
                        image_bytes_list=img_payloads,
                    )
                    enrolled.append(entity)

        return {
            "ok": True,
            "enrolled_count": len(enrolled),
            "enrolled": enrolled,
            "group_manifests": group_manifests,
        }

    def log_detection(
        self,
        camera_name: str,
        camera_type: str,
        category: str,
        entity_id: str,
        name: str,
        role_or_subcategory: str,
        confidence: float,
        source: str = "universal_engine",
        quality_badge: str = "HD",
        crop_path: str = "",
        ref_image_path: str = "",
        dedup_sec: float = 15.0,
    ) -> bool:
        key = f"{camera_name}|{entity_id}|{name}"
        now = time.time()
        with self._lock:
            if now - self._dedup_cache.get(key, 0.0) < dedup_sec:
                return False
            self._dedup_cache[key] = now

        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO detection_logs (
                    timestamp, camera_name, camera_type, category, entity_id, name,
                    role_or_subcategory, confidence, source, quality_badge, crop_path, ref_image_path
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    _now_iso(),
                    camera_name,
                    camera_type,
                    category,
                    entity_id,
                    name,
                    role_or_subcategory,
                    round(float(confidence), 4),
                    source,
                    quality_badge,
                    crop_path,
                    ref_image_path,
                ),
            )
        return True

    def list_logs(self, camera: str = "", category: str = "", search: str = "", date: str = "", limit: int = 120) -> list[dict[str, Any]]:
        with self._conn() as conn:
            sql = "SELECT * FROM detection_logs WHERE 1=1"
            params: list[Any] = []
            if camera.strip():
                sql += " AND LOWER(camera_name) LIKE LOWER(?)"
                params.append(f"%{camera.strip()}%")
            if category.strip() and category.lower() != "all":
                sql += " AND LOWER(category) = LOWER(?)"
                params.append(category.strip())
            if search.strip():
                like = f"%{search.strip()}%"
                sql += " AND (name LIKE ? OR entity_id LIKE ? OR role_or_subcategory LIKE ?)"
                params.extend([like, like, like])
            if date.strip():
                sql += " AND timestamp LIKE ?"
                params.append(f"{date.strip()}%")
            sql += " ORDER BY id DESC LIMIT ?"
            params.append(max(1, min(limit, 500)))
            return [dict(r) for r in conn.execute(sql, params).fetchall()]

    def record_indexed_file(
        self,
        filename: str,
        file_type: str,
        extension: str,
        size_bytes: int,
        sha256: str,
        status: str,
        summary: str,
        extracted_text: str = "",
        items_count: int = 0,
    ) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO indexed_files (
                    filename, file_type, extension, size_bytes, sha256, status, summary, extracted_text, items_count, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    filename,
                    file_type,
                    extension,
                    int(size_bytes),
                    sha256,
                    status,
                    summary[:500],
                    extracted_text[:4000],
                    int(items_count),
                    _now_iso(),
                ),
            )

    def list_indexed_files(self, search: str = "", limit: int = 100) -> list[dict[str, Any]]:
        with self._conn() as conn:
            sql = "SELECT id, filename, file_type, extension, size_bytes, sha256, status, summary, items_count, created_at FROM indexed_files WHERE 1=1"
            params: list[Any] = []
            if search.strip():
                like = f"%{search.strip()}%"
                sql += " AND (filename LIKE ? OR file_type LIKE ? OR summary LIKE ? OR extracted_text LIKE ?)"
                params.extend([like, like, like, like])
            sql += " ORDER BY id DESC LIMIT ?"
            params.append(max(1, min(limit, 300)))
            return [dict(r) for r in conn.execute(sql, params).fetchall()]

    def export_logs(self, fmt: str = "logs_csv", **filters: str) -> tuple[str, str, str]:
        """Returns (content, mime_type, download_filename)."""
        rows = self.list_logs(
            camera=filters.get("camera", ""),
            category=filters.get("category", ""),
            search=filters.get("search", ""),
            date=filters.get("date", ""),
            limit=500,
        )
        if fmt == "detections_json":
            payload = {
                "exported_at": _now_iso(),
                "total_detected": len(rows),
                "detections": [
                    {
                        "label": f"{r['entity_id']}_{r['name'].replace(' ', '_')}" if r["entity_id"] not in ("UNKNOWN", "") else r["name"],
                        "name": r["name"],
                        "sap_id": r["entity_id"],
                        "role": r["role_or_subcategory"],
                        "category": r["category"],
                        "camera_name": r["camera_name"],
                        "confidence": r["confidence"],
                        "quality_badge": r["quality_badge"],
                        "timestamp": r["timestamp"],
                        "status": "Identified" if r["entity_id"] not in ("UNKNOWN", "") else "Unknown",
                    }
                    for r in rows
                ],
            }
            return json.dumps(payload, indent=2), "application/json", "detections.json"

        buf = io.StringIO()
        writer = csv.writer(buf)
        if fmt == "detections_csv":
            writer.writerow(["label", "name", "sap_id", "role", "status", "category", "camera_name", "confidence", "timestamp"])
            for r in rows:
                lbl = f"{r['entity_id']}_{r['name'].replace(' ', '_')}" if r["entity_id"] not in ("UNKNOWN", "") else r["name"]
                writer.writerow([
                    lbl, r["name"], r["entity_id"], r["role_or_subcategory"],
                    "Identified" if r["entity_id"] not in ("UNKNOWN", "") else "Unknown",
                    r["category"], r["camera_name"], r["confidence"], r["timestamp"],
                ])
            return buf.getvalue(), "text/csv; charset=utf-8", "detections.csv"

        writer.writerow(["timestamp", "camera_name", "camera_type", "category", "item_or_person_id", "name", "role_or_subcategory", "confidence", "source", "quality_badge"])
        for r in rows:
            writer.writerow([
                r["timestamp"], r["camera_name"], r["camera_type"], r["category"],
                r["entity_id"], r["name"], r["role_or_subcategory"], r["confidence"], r["source"], r["quality_badge"],
            ])
        return buf.getvalue(), "text/csv; charset=utf-8", "logs.csv"

    # ------------------------------------------------------------------
    # Live Target Watchlist ("Find & Track This Person on Live Camera")
    # ------------------------------------------------------------------

    def add_watch_target(self, label: str, image_bytes: bytes, notes: str = "") -> dict[str, Any]:
        """Registers a single target photo in the live camera watchlist using ArcFace 512-D (or fallback)."""
        import base64 as _b64
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        clean_label = (label or "").strip()[:80] or "Watched Person"
        if not image_bytes:
            return {"ok": False, "error": "Empty target image received."}
        img = cv2.imdecode(np.frombuffer(image_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if img is None or getattr(img, "size", 0) == 0:
            return {"ok": False, "error": "Could not decode target image."}

        emb: list[float] = []
        h, w = img.shape[:2]
        crop = img
        if self._face_engine.ready:
            found = self._face_engine.detect_and_embed_all(img, multiscale=True)
            if not found:
                # Upscale tight face crops before giving up
                up, _ = upscale_small_crop(img, min_dim=224, trigger_below=160)
                found = self._face_engine.detect_and_embed_all(up, multiscale=False)
                if found:
                    img = up
                    h, w = img.shape[:2]
            if not found:
                return {"ok": False, "error": "No clear face found in target photo."}
            found.sort(key=lambda f: (f["box"][2] - f["box"][0]) * (f["box"][3] - f["box"][1]), reverse=True)
            best = found[0]
            emb = list(best.get("embedding") or [])
            x1, y1, x2, y2 = [max(0, int(round(v))) for v in best["box"]]
            x2, y2 = min(w, x2), min(h, y2)
            if x2 > x1 + 4 and y2 > y1 + 4:
                crop = img[y1:y2, x1:x2]
        else:
            emb = self.extract_embedding(img)

        if not emb:
            return {"ok": False, "error": "Could not extract face embedding from target photo."}

        ch, cw = crop.shape[:2]
        if max(ch, cw) > 160:
            sc = 160.0 / max(ch, cw)
            crop = cv2.resize(crop, (max(1, int(cw * sc)), max(1, int(ch * sc))))
        ok_enc, buf = cv2.imencode(".jpg", crop, [int(cv2.IMWRITE_JPEG_QUALITY), 84])
        thumb_b64 = "data:image/jpeg;base64," + _b64.b64encode(buf.tobytes()).decode("ascii") if ok_enc else ""

        target_id = f"WT-{int(time.time() * 1000) % 100000000}"
        created_at = _now_iso()
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO watch_targets (target_id, label, notes, embedding_json, thumb_base64, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (target_id, clean_label, (notes or "").strip()[:240], json.dumps(emb), thumb_b64, created_at),
            )
        return {
            "ok": True,
            "target": {
                "target_id": target_id,
                "label": clean_label,
                "notes": (notes or "").strip()[:240],
                "thumb_base64": thumb_b64,
                "created_at": created_at,
                "embedding_dim": len(emb),
            },
        }

    def list_watch_targets(self) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT target_id, label, notes, thumb_base64, created_at FROM watch_targets ORDER BY id DESC"
            ).fetchall()
        return [dict(r) for r in rows]

    def delete_watch_target(self, target_id: str) -> bool:
        tid = (target_id or "").strip()
        if not tid:
            return False
        with self._conn() as conn:
            cur = conn.execute("DELETE FROM watch_targets WHERE target_id = ?", (tid,))
        return cur.rowcount > 0

    def match_watch_targets(
        self,
        frame: Any,
        precomputed_faces: list[dict[str, Any]] | None = None,
        threshold: float = 0.38,
    ) -> list[dict[str, Any]]:
        """Matches detected faces in `frame` against active watch_targets."""
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT target_id, label, notes, embedding_json, thumb_base64 FROM watch_targets ORDER BY id DESC"
            ).fetchall()
        if not rows:
            return []

        targets: list[tuple[sqlite3.Row, list[float]]] = []
        target_dim = 512 if self._face_engine.ready else 192
        for r in rows:
            try:
                vec = json.loads(r["embedding_json"] or "[]")
            except Exception:
                continue
            if vec and len(vec) == target_dim:
                targets.append((r, vec))
        if not targets:
            return []

        eff_thresh = float(threshold if self._face_engine.ready else max(threshold, 0.72))
        if precomputed_faces is not None:
            detected = precomputed_faces
        elif self._face_engine.ready:
            detected = self._face_engine.detect_and_embed_all(frame, multiscale=False)
        else:
            h, w = frame.shape[:2]
            detected = []
            for fb in self.detect_face_boxes(frame):
                x1, y1, x2, y2 = [max(0, int(round(v))) for v in fb]
                x2, y2 = min(w, x2), min(h, y2)
                if x2 > x1 + 4 and y2 > y1 + 4:
                    detected.append({"box": [float(x1), float(y1), float(x2), float(y2)], "embedding": self.extract_embedding(frame[y1:y2, x1:x2])})

        hits: list[dict[str, Any]] = []
        for df in detected:
            emb = df.get("embedding") or []
            if not emb or len(emb) != target_dim:
                continue
            best_sim = -1.0
            best_row: sqlite3.Row | None = None
            for r, vec in targets:
                sim = _cosine_sim(emb, vec)
                if sim > best_sim:
                    best_sim = sim
                    best_row = r
            if best_row is not None and best_sim >= eff_thresh:
                hits.append({
                    "target_id": str(best_row["target_id"]),
                    "label": str(best_row["label"]),
                    "notes": str(best_row["notes"]),
                    "similarity": round(float(best_sim), 4),
                    "match_pct": round(max(0.0, min(100.0, float(best_sim) * 100.0)), 1),
                    "box": [round(float(v), 1) for v in (df.get("box") or [0, 0, 0, 0])],
                    "thumb_base64": str(best_row["thumb_base64"]),
                })
        return hits
