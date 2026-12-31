#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — 4-Point Perspective Homography, Constant-Acceleration Kalman TTC,
Stream Anti-Spoof & Universal Sound Classifier
======================================================================================
1. StreamAntiSpoofGuard: Detects lens blinding, frozen-frame injection, and looped CCTV replay.
2. KalmanTrack2D: 6-state Constant-Acceleration Kalman Filter [x, y, vx, vy, ax, ay].
3. TrajectoryTTCPredictor: 4-point perspective homography (real-world meters & km/h)
   + Kalman-smoothed TTC & 5-step projected trajectory curves for 60 FPS canvas HUD.
4. UniversalSoundClassifier: Multi-domain DSP sound classifier fallback.
"""

from __future__ import annotations

import collections
import math
import time
from typing import Any, Deque, Dict, List, Tuple

import numpy as np


class StreamAntiSpoofGuard:
    """Detects camera sabotage: lens blinding, frozen frame injection, and short-loop replay spoofing."""

    def __init__(self) -> None:
        self._hashes: Dict[str, Deque[int]] = collections.defaultdict(lambda: collections.deque(maxlen=45))
        self._static_count: Dict[str, int] = collections.defaultdict(int)

    def _dhash(self, frame: Any) -> int:
        import cv2  # type: ignore

        small = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (9, 8))
        diff = small[:, 1:] > small[:, :-1]
        bits = 0
        for b in diff.flatten():
            bits = (bits << 1) | int(b)
        return bits

    def inspect(self, camera_id: str, frame: Any) -> Tuple[bool, str]:
        try:
            import cv2  # type: ignore

            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            std_dev = float(np.std(gray))
            if std_dev < 4.5:
                return False, f"Camera lens blinded/occluded (pixel std={std_dev:.1f})"

            h = self._dhash(frame)
            hist = self._hashes[camera_id]
            if hist and hist[-1] == h:
                self._static_count[camera_id] += 1
            else:
                self._static_count[camera_id] = 0

            if len(hist) >= 30 and list(hist)[-5:] == list(hist)[-25:-20]:
                hist.append(h)
                return False, "Looped CCTV video replay spoof detected"

            hist.append(h)
            if self._static_count[camera_id] >= 90:
                return False, "Frozen frame / RTSP stream hijack suspected (90 identical frames)"
            return True, "STREAM_AUTHENTIC"
        except Exception:
            return True, "STREAM_AUTHENTIC"


class KalmanTrack2D:
    """6-state Constant-Acceleration Kalman Filter: state [x, y, vx, vy, ax, ay]."""

    def __init__(self, x: float, y: float, now: float) -> None:
        self.state = np.array([x, y, 0.0, 0.0, 0.0, 0.0], dtype=np.float64)
        self.P = np.diag([1.0, 1.0, 25.0, 25.0, 100.0, 100.0]).astype(np.float64)
        self.H = np.array(
            [
                [1.0, 0.0, 0.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, 0.0, 0.0, 0.0],
            ],
            dtype=np.float64,
        )
        self.R = np.diag([0.25, 0.25]).astype(np.float64)
        self.last_ts = now

    def update(self, mx: float, my: float, now: float) -> np.ndarray:
        dt = float(np.clip(now - self.last_ts, 0.02, 2.0))
        self.last_ts = now
        dt2 = 0.5 * dt * dt
        F = np.array(
            [
                [1.0, 0.0, dt, 0.0, dt2, 0.0],
                [0.0, 1.0, 0.0, dt, 0.0, dt2],
                [0.0, 0.0, 1.0, 0.0, dt, 0.0],
                [0.0, 0.0, 0.0, 1.0, 0.0, dt],
                [0.0, 0.0, 0.0, 0.0, 0.85, 0.0],
                [0.0, 0.0, 0.0, 0.0, 0.0, 0.85],
            ],
            dtype=np.float64,
        )
        Q = np.diag([0.05, 0.05, 0.5, 0.5, 1.2, 1.2]).astype(np.float64) * dt

        # Predict
        x_pred = F @ self.state
        P_pred = F @ self.P @ F.T + Q

        # Update
        z = np.array([mx, my], dtype=np.float64)
        y_res = z - (self.H @ x_pred)
        S = self.H @ P_pred @ self.H.T + self.R
        K = P_pred @ self.H.T @ np.linalg.inv(S)
        self.state = x_pred + K @ y_res
        self.P = (np.eye(6) - K @ self.H) @ P_pred
        return self.state

    def project(self, steps: int = 5, step_sec: float = 0.5) -> List[List[float]]:
        x, y, vx, vy, ax, ay = self.state.tolist()
        path: List[List[float]] = []
        for i in range(1, steps + 1):
            t = i * step_sec
            px = x + vx * t + 0.5 * ax * t * t
            py = y + vy * t + 0.5 * ay * t * t
            path.append([round(px, 2), round(py, 2)])
        return path


class TrajectoryTTCPredictor:
    """10x Predictive Safety: 4-Point Perspective Homography + Kalman Filter TTC & speed (km/h)."""

    def __init__(self, pixels_per_meter: float = 18.0) -> None:
        self.ppm = max(1.0, float(pixels_per_meter))
        self._kalman: Dict[str, KalmanTrack2D] = {}
        self._homographies: Dict[str, np.ndarray] = {}
        self._calibration_meta: Dict[str, Dict[str, Any]] = {}

    def set_homography(
        self,
        camera_id: str,
        image_pts: List[List[float]],
        world_pts: List[List[float]],
    ) -> Dict[str, Any]:
        """Configures 4-point perspective homography mapping pixel (x,y) -> real-world meters (X,Y)."""
        import cv2  # type: ignore

        if len(image_pts) != 4 or len(world_pts) != 4:
            raise ValueError("Homography requires exactly 4 image points and 4 world meter points.")
        src = np.asarray(image_pts, dtype=np.float32)
        dst = np.asarray(world_pts, dtype=np.float32)
        H = cv2.getPerspectiveTransform(src, dst)
        self._homographies[camera_id] = H
        meta = {
            "camera_id": camera_id,
            "calibrated": True,
            "image_pts": image_pts,
            "world_pts": world_pts,
        }
        self._calibration_meta[camera_id] = meta
        return meta

    def get_homography_status(self, camera_id: str) -> Dict[str, Any]:
        return self._calibration_meta.get(camera_id, {"camera_id": camera_id, "calibrated": False, "pixels_per_meter": self.ppm})

    def _to_world_meters(self, camera_id: str, px: float, py: float) -> Tuple[float, float]:
        H = self._homographies.get(camera_id)
        if H is not None:
            try:
                import cv2  # type: ignore

                pt = np.array([[[px, py]]], dtype=np.float32)
                wp = cv2.perspectiveTransform(pt, H)
                return float(wp[0, 0, 0]), float(wp[0, 0, 1])
            except Exception:
                pass
        return px / self.ppm, py / self.ppm

    def update_and_predict(
        self,
        camera_id: str,
        tracks: List[Dict[str, Any]],
        warn_ttc_sec: float = 3.5,
        danger_radius_m: float = 1.8,
        now_override: float | None = None,
    ) -> List[Dict[str, Any]]:
        now = now_override if now_override is not None else time.time()
        active: List[Dict[str, Any]] = []
        calibrated = camera_id in self._homographies

        for t in tracks:
            key = f"{camera_id}_{t['tid']}"
            wx, wy = self._to_world_meters(camera_id, float(t["center"][0]), float(t["center"][1]))
            kf = self._kalman.get(key)
            if kf is None:
                kf = KalmanTrack2D(wx, wy, now)
                self._kalman[key] = kf
                state = kf.state
            else:
                state = kf.update(wx, wy, now)
            vx, vy = float(state[2]), float(state[3])
            speed_mps = math.hypot(vx, vy)
            speed_kmh = round(speed_mps * 3.6, 1)
            active.append({
                **t,
                "wx": float(state[0]),
                "wy": float(state[1]),
                "vx": vx,
                "vy": vy,
                "speedKmh": speed_kmh,
                "projectedPath": kf.project(steps=5, step_sec=0.5),
            })

        alerts: List[Dict[str, Any]] = []
        n = len(active)
        for i in range(n):
            for j in range(i + 1, n):
                a, b = active[i], active[j]
                pair = {str(a["label"]).lower(), str(b["label"]).lower()}
                if not (pair & {"car", "truck", "bus", "motorcycle", "forklift"}):
                    continue
                rx = b["wx"] - a["wx"]
                ry = b["wy"] - a["wy"]
                rvx = b["vx"] - a["vx"]
                rvy = b["vy"] - a["vy"]
                rv_sq = rvx * rvx + rvy * rvy
                if rv_sq < 0.08:
                    continue
                t_star = -(rx * rvx + ry * rvy) / rv_sq
                if 0.2 <= t_star <= warn_ttc_sec:
                    min_dist_m = math.hypot(rx + rvx * t_star, ry + rvy * t_star)
                    if min_dist_m <= danger_radius_m:
                        alerts.append(
                            {
                                "type": "ttc_near_miss_prediction",
                                "cameraId": camera_id,
                                "pair": f"{a['label']}#{a['tid']} <-> {b['label']}#{b['tid']}",
                                "ttcSeconds": round(t_star, 2),
                                "closestDistanceMeters": round(min_dist_m, 2),
                                "maxSpeedKmh": max(a["speedKmh"], b["speedKmh"]),
                                "calibratedHomography": calibrated,
                                "projectedPaths": {
                                    str(a["tid"]): a["projectedPath"],
                                    str(b["tid"]): b["projectedPath"],
                                },
                                "severity": "CRITICAL" if t_star < 1.5 else "HIGH",
                            }
                        )
        return alerts


class UniversalSoundClassifier:
    """Classifies all major safety, security, industrial, human, and animal sound types from DSP metrics."""

    @staticmethod
    def classify(
        rms_db: float,
        peak_db: float,
        centroid_hz: float,
        zcr: float,
        harmonicity: float = 0.2,
    ) -> Dict[str, Any]:
        crest_db = peak_db - rms_db
        if rms_db < -55.0 and peak_db < -42.0:
            return {"category": "silence", "label": "Quiet / Safe Silence", "severity": "LOW", "confidence": 0.95}
        if peak_db >= -6.0 and crest_db >= 14.0 and centroid_hz >= 3200:
            return {"category": "glass", "label": "Glass Shatter / Breakage", "severity": "CRITICAL", "confidence": 0.88}
        if peak_db >= -4.0 and crest_db >= 15.0:
            return {"category": "gunshot", "label": "Impulsive Gunshot / Explosion / Bang", "severity": "CRITICAL", "confidence": 0.86}
        if harmonicity >= 0.58 and 1000 <= centroid_hz <= 4200 and rms_db >= -26.0:
            return {"category": "alarm", "label": "Fire Alarm / Siren / Warning Horn", "severity": "HIGH", "confidence": 0.89}
        if rms_db >= -18.0 and 1200 <= centroid_hz <= 3800 and zcr >= 0.14:
            return {"category": "distress", "label": "Human Scream / Distress Shout", "severity": "CRITICAL", "confidence": 0.84}
        if centroid_hz >= 4500 and rms_db >= -32.0 and zcr >= 0.30:
            return {"category": "gas_hiss", "label": "High-Pressure Gas / Steam Leak Hiss", "severity": "HIGH", "confidence": 0.82}
        if centroid_hz <= 380 and rms_db >= -22.0:
            return {"category": "machinery_fault", "label": "Heavy Machinery Rumble / Grinding", "severity": "MEDIUM", "confidence": 0.79}
        if 350 <= centroid_hz <= 1400 and rms_db >= -30.0 and crest_db >= 8.0:
            return {"category": "animal", "label": "Dog Bark / Animal Distress", "severity": "MEDIUM", "confidence": 0.74}
        if 300 <= centroid_hz <= 2800 and rms_db >= -36.0:
            return {"category": "speech", "label": "Human Speech / Crowd Voice", "severity": "LOW", "confidence": 0.78}
        return {"category": "ambient", "label": "Normal Ambient Background", "severity": "LOW", "confidence": 0.72}
