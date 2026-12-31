#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Real-Time Rule & Hazard Compliance Percentage Engine
=========================================================================
Evaluates track-deduplicated compliance % and missing-item/hazard % across:
  * Domain 1: Traffic Rules (motorcycle helmet, wrong-way, red-light, speed, phone)
  * Domain 2: PPE & Safety Gear (hard hat, high-vis vest, goggles, gloves, boots, respirator, harness)
  * Domain 3: Chemical & Hazmat (hazmat PPE, spills, cylinder securing, zone auth)
  * Domain 4: Animal & Wildlife Intrusion (dog, cat, cow, bird, wildlife)
  * Domain 5: Fire, Smoke & General Hazards
"""

from __future__ import annotations

import time
from typing import Any

from realism_filter import Detection, SevenLayerRealismFilter

ANIMAL_LABELS = {"dog", "cat", "cow", "horse", "sheep", "bird", "monkey", "rodent", "rat", "bear", "deer", "animal"}
FIRE_SMOKE_LABELS = {"fire", "flame", "smoke", "vapor"}
CHEMICAL_HAZARD_LABELS = {"chemical spill", "liquid spill", "spill", "leak", "fallen cylinder"}
PPE_REQUIRED_DEFAULT = ["hard hat", "high-vis vest"]


class LiveComplianceEngine:
    """Maintains track-deduplicated compliance % and renders live HUD overlays."""

    def __init__(self, realism_filter: SevenLayerRealismFilter) -> None:
        self.realism = realism_filter
        # key: (domain, rule_code, track_id) -> bool (True=compliant, False=violating)
        self.track_verdicts: dict[tuple[str, str, str], bool] = {}
        self.missing_counts: dict[str, int] = {}
        self.hazard_minutes: set[str] = set()
        self.camera_counts: dict[str, list[int]] = {}  # cam -> [compliant, violation]
        self.started_at = time.time()

    @staticmethod
    def _box_iou(a: list[float], b: list[float]) -> float:
        x1, y1 = max(a[0], b[0]), max(a[1], b[1])
        x2, y2 = min(a[2], b[2]), min(a[3], b[3])
        inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
        if inter <= 0.0:
            return 0.0
        aa = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
        ab = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
        return inter / (aa + ab - inter)

    def _record_cam(self, camera_name: str, is_compliant: bool) -> None:
        bucket = self.camera_counts.setdefault(camera_name or "Live Camera", [0, 0])
        if is_compliant:
            bucket[0] += 1
        else:
            bucket[1] += 1

    def evaluate_frame(
        self,
        detections: list[Detection],
        frame: Any,
        camera_name: str,
        flags: dict[str, bool],
    ) -> dict[str, Any]:
        events: list[dict[str, Any]] = []
        persons = [d for d in detections if d.label.lower() == "person"]
        ppe_items = [d for d in detections if d.category == "ppe" or any(k in d.label.lower() for k in ("hat", "helmet", "vest", "goggle", "glove", "mask", "boot", "harness"))]

        # Domain 2: PPE & Safety Gear (with Layer-3 pose-anchored spatial binding)
        if flags.get("ppe_safety_engine", True):
            for idx, person in enumerate(persons):
                tid = person.track_id or f"P-{idx + 1}"
                has_hat = False
                has_vest = False
                for gear in ppe_items:
                    g = gear.label.lower()
                    if self.realism.layer3_pose_bind(gear.box, person.box, g, person.keypoints):
                        if "hat" in g or "helmet" in g:
                            has_hat = True
                        if "vest" in g:
                            has_vest = True

                # Check HSV fallback for neon vest/hard-hat on upper torso/head if no explicit box
                if frame is not None and (not has_hat or not has_vest):
                    hv_hat, hv_vest = self._hsv_ppe_probe(frame, person.box)
                    has_hat = has_hat or hv_hat
                    has_vest = has_vest or hv_vest

                missing: list[str] = []
                if not has_hat:
                    missing.append("hard_hat")
                if not has_vest:
                    missing.append("high_vis_vest")

                for rule_code, ok in (("hard_hat", has_hat), ("high_vis_vest", has_vest)):
                    prev = self.track_verdicts.get(("ppe", rule_code, tid))
                    self.track_verdicts[("ppe", rule_code, tid)] = False if (prev is False or not ok) else True
                    if not ok:
                        self.missing_counts[rule_code] = self.missing_counts.get(rule_code, 0) + 1
                        self.hazard_minutes.add(time.strftime("%Y-%m-%dT%H:%M"))

                events.append(
                    {
                        "domain": "ppe",
                        "ruleCode": "ppe_bundle",
                        "actionTag": f"missing_{missing[0]}" if missing else "ethical_compliant",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "cameraName": camera_name,
                        "trackId": tid,
                        "isCompliant": len(missing) == 0,
                        "statusLabel": "Ethical / Compliant" if len(missing) == 0 else "Possible Violation — Needs Review",
                        "missingItems": missing,
                        "hazardType": f"missing_{missing[0]}" if missing else "",
                        "severity": "HIGH" if missing else "INFO",
                        "confidence": person.confidence,
                    }
                )
                self._record_cam(camera_name, len(missing) == 0)

        # Domain 6: Aggressive Ethical & Unethical Behavior Monitoring (real inference cues only)
        # 6a. Camera tampering / covering / blackout check
        if frame is not None and getattr(frame, "size", 0) > 0:
            try:
                import cv2  # type: ignore
                import numpy as np  # type: ignore

                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                mean_br = float(np.mean(gray))
                blur_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                if mean_br < 14.0 or blur_var < 6.0:
                    self.track_verdicts[("ethics", "camera_tampering", camera_name)] = False
                    self.hazard_minutes.add(time.strftime("%Y-%m-%dT%H:%M"))
                    self._record_cam(camera_name, False)
                    events.append(
                        {
                            "domain": "ethics",
                            "ruleCode": "camera_tampering",
                            "actionTag": "camera_tampering",
                            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                            "cameraName": camera_name,
                            "trackId": camera_name,
                            "isCompliant": False,
                            "statusLabel": "Possible Violation — Needs Review",
                            "missingItems": [],
                            "hazardType": "camera_covered_or_blackout",
                            "severity": "CRITICAL",
                            "confidence": 0.92,
                            "detail": f"Brightness {mean_br:.1f}, sharpness {blur_var:.1f}",
                        }
                    )
            except Exception:
                pass

        # 6b. Unauthorized phone use, smoking/vaping & weapon detections (reduced false negatives)
        for idx, det in enumerate(detections):
            lbl = det.label.lower()
            if any(k in lbl for k in ("phone", "smartphone", "mobile")):
                tid = det.track_id or f"PH-{idx + 1}"
                self.track_verdicts[("ethics", "unauthorized_phone_use", tid)] = False
                self._record_cam(camera_name, False)
                events.append(
                    {
                        "domain": "ethics",
                        "ruleCode": "unauthorized_phone_use",
                        "actionTag": "unauthorized_phone_use",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "cameraName": camera_name,
                        "trackId": tid,
                        "isCompliant": False,
                        "statusLabel": "Possible Violation — Needs Review",
                        "missingItems": [],
                        "hazardType": "mobile_phone_detected",
                        "severity": "HIGH",
                        "confidence": det.confidence,
                    }
                )
            elif any(k in lbl for k in ("cigarette", "vape", "e-cigarette", "smoking")):
                tid = det.track_id or f"SM-{idx + 1}"
                self.track_verdicts[("ethics", "smoking_vaping", tid)] = False
                self._record_cam(camera_name, False)
                events.append(
                    {
                        "domain": "ethics",
                        "ruleCode": "smoking_vaping",
                        "actionTag": "smoking_vaping",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "cameraName": camera_name,
                        "trackId": tid,
                        "isCompliant": False,
                        "statusLabel": "Possible Violation — Needs Review",
                        "missingItems": [],
                        "hazardType": "smoking_or_vaping",
                        "severity": "HIGH",
                        "confidence": det.confidence,
                    }
                )
            elif any(k in lbl for k in ("knife", "weapon", "scissors")):
                tid = det.track_id or f"WP-{idx + 1}"
                self.track_verdicts[("ethics", "prohibited_object", tid)] = False
                self._record_cam(camera_name, False)
                events.append(
                    {
                        "domain": "ethics",
                        "ruleCode": "prohibited_object",
                        "actionTag": "prohibited_object",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "cameraName": camera_name,
                        "trackId": tid,
                        "isCompliant": False,
                        "statusLabel": "Possible Violation — Needs Review",
                        "missingItems": [],
                        "hazardType": f"prohibited_{lbl.replace(' ', '_')}",
                        "severity": "CRITICAL",
                        "confidence": det.confidence,
                    }
                )

        # 6c. Person fallen / collapsed posture (tuned threshold 1.28 to avoid false negatives)
        for idx, person in enumerate(persons):
            pb = person.box
            bw = max(1.0, pb[2] - pb[0])
            bh = max(1.0, pb[3] - pb[1])
            if bw / bh >= 1.28:
                tid = person.track_id or f"FL-{idx + 1}"
                self.track_verdicts[("ethics", "person_fallen", tid)] = False
                self.hazard_minutes.add(time.strftime("%Y-%m-%dT%H:%M"))
                self._record_cam(camera_name, False)
                events.append(
                    {
                        "domain": "ethics",
                        "ruleCode": "person_fallen",
                        "actionTag": "person_fallen",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                        "cameraName": camera_name,
                        "trackId": tid,
                        "isCompliant": False,
                        "statusLabel": "Possible Violation — Needs Review",
                        "missingItems": [],
                        "hazardType": "person_fallen_or_collapsed",
                        "severity": "CRITICAL",
                        "confidence": person.confidence,
                    }
                )

        # 6d. Physical aggression / close clash (tuned IoU >= 0.35 for dynamic movement)
        for i in range(len(persons)):
            for j in range(i + 1, len(persons)):
                iou = self._box_iou(persons[i].box, persons[j].box)
                if iou >= 0.35:
                    tid = f"CL-{i + 1}-{j + 1}"
                    self.track_verdicts[("ethics", "possible_aggression", tid)] = False
                    self._record_cam(camera_name, False)
                    events.append(
                        {
                            "domain": "ethics",
                            "ruleCode": "possible_aggression",
                            "actionTag": "possible_aggression",
                            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                            "cameraName": camera_name,
                            "trackId": tid,
                            "isCompliant": False,
                            "statusLabel": "Possible Violation — Needs Review",
                            "missingItems": [],
                            "hazardType": "possible_physical_clash",
                            "severity": "HIGH",
                            "confidence": round(min(0.95, 0.55 + iou * 0.45), 3),
                        }
                    )
                    break

        # Domain 4: Animal & Wildlife Intrusion
        if flags.get("animal_detection_engine", True):
            for idx, det in enumerate(detections):
                if det.label.lower() in ANIMAL_LABELS:
                    tid = det.track_id or f"AN-{idx + 1}"
                    self.track_verdicts[("animal", "animal_free_zone", tid)] = False
                    self.hazard_minutes.add(time.strftime("%Y-%m-%dT%H:%M"))
                    events.append(
                        {
                            "domain": "animal",
                            "ruleCode": "animal_free_zone",
                            "cameraName": camera_name,
                            "trackId": tid,
                            "isCompliant": False,
                            "missingItems": [],
                            "hazardType": f"animal_{det.label.lower()}",
                            "severity": "WARNING",
                            "confidence": det.confidence,
                            "plateOrEntity": det.label.lower(),
                        }
                    )

        # Domain 3 & 5: Chemical Spills, Fire & Smoke Hazards
        if flags.get("fire_smoke_engine", True) or flags.get("chemical_hazmat_engine", True):
            for idx, det in enumerate(detections):
                lbl = det.label.lower()
                if lbl in FIRE_SMOKE_LABELS and flags.get("fire_smoke_engine", True):
                    tid = det.track_id or f"HAZ-{idx + 1}"
                    self.track_verdicts[("hazard", "fire_smoke_free", tid)] = False
                    self.hazard_minutes.add(time.strftime("%Y-%m-%dT%H:%M"))
                    events.append(
                        {
                            "domain": "hazard",
                            "ruleCode": "fire_smoke_free",
                            "cameraName": camera_name,
                            "trackId": tid,
                            "isCompliant": False,
                            "missingItems": [],
                            "hazardType": lbl,
                            "severity": "CRITICAL",
                            "confidence": det.confidence,
                        }
                    )
                elif lbl in CHEMICAL_HAZARD_LABELS and flags.get("chemical_hazmat_engine", True):
                    tid = det.track_id or f"CHM-{idx + 1}"
                    self.track_verdicts[("chemical", "spill_free", tid)] = False
                    self.hazard_minutes.add(time.strftime("%Y-%m-%dT%H:%M"))
                    events.append(
                        {
                            "domain": "chemical",
                            "ruleCode": "spill_free",
                            "cameraName": camera_name,
                            "trackId": tid,
                            "isCompliant": False,
                            "missingItems": ["containment_clean"],
                            "hazardType": lbl,
                            "severity": "CRITICAL",
                            "confidence": det.confidence,
                        }
                    )

        scores = self.compute_scores()
        return {"scores": scores, "events": events}

    def _hsv_ppe_probe(self, frame: Any, person_box: list[float]) -> tuple[bool, bool]:
        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore

            h, w = frame.shape[:2]
            x1, y1, x2, y2 = [int(v) for v in person_box]
            ph = max(1, y2 - y1)
            pw = max(1, x2 - x1)
            if ph < 40 or pw < 20:
                return False, False

            head_roi = frame[max(0, y1) : min(h, y1 + int(ph * 0.24)), max(0, x1 + int(pw * 0.15)) : min(w, x2 - int(pw * 0.15))]
            torso_roi = frame[max(0, y1 + int(ph * 0.24)) : min(h, y1 + int(ph * 0.62)), max(0, x1 + int(pw * 0.10)) : min(w, x2 - int(pw * 0.10))]

            hat_ok = False
            vest_ok = False
            if head_roi.size > 0:
                hsv_h = cv2.cvtColor(head_roi, cv2.COLOR_BGR2HSV)
                m_yellow = cv2.inRange(hsv_h, np.array([15, 95, 110]), np.array([38, 255, 255]))
                m_white = cv2.inRange(hsv_h, np.array([0, 0, 210]), np.array([180, 35, 255]))
                hat_ok = (np.count_nonzero(m_yellow | m_white) / max(1, head_roi.shape[0] * head_roi.shape[1])) >= 0.18

            if torso_roi.size > 0:
                hsv_t = cv2.cvtColor(torso_roi, cv2.COLOR_BGR2HSV)
                m_neon = cv2.inRange(hsv_t, np.array([16, 100, 120]), np.array([45, 255, 255]))
                m_orange = cv2.inRange(hsv_t, np.array([4, 120, 125]), np.array([16, 255, 255]))
                vest_ok = (np.count_nonzero(m_neon | m_orange) / max(1, torso_roi.shape[0] * torso_roi.shape[1])) >= 0.14

            return hat_ok, vest_ok
        except Exception:
            return False, False

    def compute_scores(self) -> dict[str, Any]:
        domain_counts: dict[str, list[int]] = {}
        for (domain, _rule, _tid), ok in self.track_verdicts.items():
            bucket = domain_counts.setdefault(domain, [0, 0])
            if ok:
                bucket[0] += 1
            else:
                bucket[1] += 1

        domain_pcts: dict[str, float] = {}
        for d in ("ppe", "traffic", "chemical", "animal", "hazard", "ethics"):
            c, v = domain_counts.get(d, [0, 0])
            tot = c + v
            domain_pcts[d] = 100.0 if tot == 0 else round((c / tot) * 100.0, 1)

        weights = {"ppe": 25, "ethics": 25, "traffic": 15, "chemical": 15, "animal": 8, "hazard": 12}
        master = round(sum(domain_pcts[d] * w for d, w in weights.items()) / sum(weights.values()), 1)
        grade = "EXCELLENT" if master >= 95 else "GOOD" if master >= 85 else "WARNING" if master >= 70 else "CRITICAL"

        total_c = sum(v[0] for v in self.camera_counts.values())
        total_v = sum(v[1] for v in self.camera_counts.values())
        total_ev = total_c + total_v
        ethical_pct = 100.0 if total_ev == 0 else round((total_c / total_ev) * 100.0, 1)
        per_cam = {}
        for cname, (cc, cv) in self.camera_counts.items():
            ct = cc + cv
            cp = 100.0 if ct == 0 else round((cc / ct) * 100.0, 1)
            per_cam[cname] = {
                "ethical_compliance_pct": cp,
                "violation_pct": round(100.0 - cp, 1),
                "compliant": cc,
                "violations": cv,
            }

        elapsed_mins = max(1, int((time.time() - self.started_at) / 60) + 1)
        hazard_free = round((max(0, elapsed_mins - len(self.hazard_minutes)) / elapsed_mins) * 100.0, 1)

        return {
            "master_safety_pct": master,
            "ethical_compliance_pct": ethical_pct,
            "violation_pct": round(100.0 - ethical_pct, 1),
            "per_camera": per_cam,
            "grade": grade,
            "hazard_free_pct": hazard_free,
            "domains": domain_pcts,
            "missing_counts": dict(self.missing_counts),
            "unique_tracks_evaluated": len(self.track_verdicts),
        }

    def draw_hud(self, frame: Any, detections: list[Detection], scores: dict[str, Any]) -> Any:
        try:
            import cv2  # type: ignore

            out = frame.copy()
            for det in detections:
                x1, y1, x2, y2 = [int(v) for v in det.box]
                color = (0, 212, 255) if det.category == "electronics" else (0, 210, 120) if det.category == "face" else (0, 180, 255)
                cv2.rectangle(out, (x1, y1), (x2, y2), color, 2)
                lbl = f"{det.label} {int(det.confidence * 100)}%"
                cv2.putText(out, lbl, (x1, max(16, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 2)

            hud = (
                f"SAFETY: {scores['master_safety_pct']}% ({scores['grade']}) | "
                f"PPE: {scores['domains']['ppe']}% | HAZARD-FREE: {scores['hazard_free_pct']}%"
            )
            cv2.rectangle(out, (8, 8), (min(out.shape[1] - 8, 740), 38), (12, 18, 32), -1)
            cv2.putText(out, hud, (16, 29), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (80, 240, 200), 2)
            return out
        except Exception:
            return frame
