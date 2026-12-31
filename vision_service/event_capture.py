#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Part 5 — 7-Shot Event Auto-Capture & Tamper-Evident SHA-256 Archive
===================================================================
Saves 7 real JPEG files per event:
  1. 01_full_frame.jpg      (untouched original — SHA-256 hashed!)
  2. 02_annotated.jpg       (boxes, labels & confidence %)
  3. 03_person_crop.jpg     (tight person crop)
  4. 04_face_crop.jpg       (tight face crop)
  5. 05_full_body_crop.jpg  (full-body padded crop)
  6. 06_wide_context.jpg    (wider context ROI around event)
  7. 07_followup_frame.jpg  (moment-later frame, or annotated followup snapshot)
Supports event types: normal | possible_violation | unknown_person
"""

from __future__ import annotations

import datetime
import hashlib
import json
import shutil
import time
from pathlib import Path
from typing import Any


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _safe_crop(img: Any, box: list[float], pad_ratio: float = 0.0) -> Any:
    h, w = img.shape[:2]
    x1, y1, x2, y2 = [float(v) for v in box]
    bw, bh = max(1.0, x2 - x1), max(1.0, y2 - y1)
    px, py = bw * pad_ratio, bh * pad_ratio
    cx1 = max(0, int(round(x1 - px)))
    cy1 = max(0, int(round(y1 - py)))
    cx2 = min(w, int(round(x2 + px)))
    cy2 = min(h, int(round(y2 + py)))
    if cx2 <= cx1 + 2 or cy2 <= cy1 + 2:
        return img.copy()
    return img[cy1:cy2, cx1:cx2].copy()


class EventCaptureManager:
    def __init__(self, workspace_dir: str | Path) -> None:
        self.root = Path(workspace_dir).resolve() / "event_captures_7"
        self.root.mkdir(parents=True, exist_ok=True)

    def capture_7_shots(
        self,
        frame: Any,
        event_type: str = "normal",
        camera_name: str = "Live Camera",
        location: str = "",
        person_name: str = "Unknown",
        person_id: str = "UNKNOWN",
        confidence: float = 0.0,
        person_box: list[float] | None = None,
        face_box: list[float] | None = None,
        followup_frame: Any = None,
        action_tag: str = "",
        timestamp: str | None = None,
    ) -> dict[str, Any]:
        import cv2  # type: ignore

        ev_type = event_type if event_type in ("normal", "possible_violation", "unknown_person") else "normal"
        uid = f"EV-{int(time.time() * 1000)}"
        ev_dir = self.root / uid
        ev_dir.mkdir(parents=True, exist_ok=True)
        ev_ts = timestamp or _now_iso()
        tag_clean = (action_tag or ev_type).strip()[:120]

        h, w = frame.shape[:2]
        p_box = person_box if person_box and len(person_box) == 4 else [w * 0.25, h * 0.1, w * 0.75, h * 0.9]
        f_box = face_box if face_box and len(face_box) == 4 else [p_box[0] + (p_box[2] - p_box[0]) * 0.25, p_box[1], p_box[2] - (p_box[2] - p_box[0]) * 0.25, p_box[1] + (p_box[3] - p_box[1]) * 0.35]

        # 1. Full untouched original frame + SHA-256
        ok1, b1 = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
        if not ok1:
            return {"ok": False, "error": "Failed to encode original frame."}
        raw_orig = b1.tobytes()
        sha256 = hashlib.sha256(raw_orig).hexdigest()
        (ev_dir / "01_full_frame.jpg").write_bytes(raw_orig)

        # 2. Annotated frame with box, specific action tag, UTC timestamp & confidence
        ann = frame.copy()
        color = (16, 185, 129) if ev_type == "normal" else ((0, 140, 255) if ev_type == "possible_violation" else (0, 200, 245))
        cv2.rectangle(ann, (int(p_box[0]), int(p_box[1])), (int(p_box[2]), int(p_box[3])), color, 3)
        cv2.rectangle(ann, (int(f_box[0]), int(f_box[1])), (int(f_box[2]), int(f_box[3])), (255, 220, 0), 2)
        banner = f"ACTION: {tag_clean} | {person_name} ({person_id}) {round(confidence * 100, 1)}% | {ev_ts}"
        cv2.rectangle(ann, (0, 0), (w, 34), (15, 23, 42), -1)
        cv2.putText(ann, banner[:108], (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (255, 255, 255), 2)
        cv2.imwrite(str(ev_dir / "02_annotated.jpg"), ann, [int(cv2.IMWRITE_JPEG_QUALITY), 88])

        # 3. Person crop (tight)
        cv2.imwrite(str(ev_dir / "03_person_crop.jpg"), _safe_crop(frame, p_box, 0.05), [int(cv2.IMWRITE_JPEG_QUALITY), 90])

        # 4. Face crop
        cv2.imwrite(str(ev_dir / "04_face_crop.jpg"), _safe_crop(frame, f_box, 0.25), [int(cv2.IMWRITE_JPEG_QUALITY), 92])

        # 5. Full-body crop (padded vertically)
        cv2.imwrite(str(ev_dir / "05_full_body_crop.jpg"), _safe_crop(frame, p_box, 0.18), [int(cv2.IMWRITE_JPEG_QUALITY), 88])

        # 6. Wide context shot
        cv2.imwrite(str(ev_dir / "06_wide_context.jpg"), _safe_crop(frame, p_box, 0.65), [int(cv2.IMWRITE_JPEG_QUALITY), 86])

        # 7. Moment-later follow-up frame
        follow = followup_frame if followup_frame is not None else frame
        cv2.imwrite(str(ev_dir / "07_followup_frame.jpg"), follow, [int(cv2.IMWRITE_JPEG_QUALITY), 86])

        shot_names = [
            "01_full_frame.jpg",
            "02_annotated.jpg",
            "03_person_crop.jpg",
            "04_face_crop.jpg",
            "05_full_body_crop.jpg",
            "06_wide_context.jpg",
            "07_followup_frame.jpg",
        ]
        shots = {s: f"/api/universal/events/captures/{uid}/{s}" for s in shot_names}
        meta = {
            "event_uid": uid,
            "event_type": ev_type,
            "action_tag": tag_clean,
            "camera_name": camera_name,
            "location": location,
            "person_name": person_name,
            "person_id": person_id,
            "confidence": round(float(confidence), 4),
            "original_sha256": sha256,
            "timestamp": ev_ts,
            "created_at": ev_ts,
            "shots": shots,
        }
        (ev_dir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        return {"ok": True, **meta}

    def delete_capture(self, uid: str) -> bool:
        safe_uid = Path(uid).name
        if not safe_uid or safe_uid in (".", ".."):
            return False
        target = (self.root / safe_uid).resolve()
        if not str(target).startswith(str(self.root) + "\\") and not str(target).startswith(str(self.root) + "/"):
            return False
        if target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
            return True
        return False

    def clear_all_captures(self) -> int:
        removed = 0
        for d in list(self.root.iterdir()):
            if d.is_dir():
                shutil.rmtree(d, ignore_errors=True)
                removed += 1
        return removed

    def list_captures(self, event_type: str = "all", limit: int = 40) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        dirs = sorted((d for d in self.root.iterdir() if d.is_dir()), key=lambda p: p.name, reverse=True)
        for d in dirs:
            mp = d / "meta.json"
            if not mp.is_file():
                continue
            try:
                meta = json.loads(mp.read_text(encoding="utf-8"))
            except Exception:
                continue
            if event_type != "all" and meta.get("event_type") != event_type:
                continue
            out.append(meta)
            if len(out) >= limit:
                break
        return out

    def get_shot_path(self, uid: str, filename: str) -> Path | None:
        safe_uid = Path(uid).name
        safe_file = Path(filename).name
        p = (self.root / safe_uid / safe_file).resolve()
        if not str(p).startswith(str(self.root) + "\\") and not str(p).startswith(str(self.root) + "/"):
            return None
        return p if p.is_file() else None
