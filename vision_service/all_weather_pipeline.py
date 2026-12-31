# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""Adaptive All-Weather Restoration, Wind-Shake Stabilization, Class-Aware Soft-NMS,
and Aggressive 3-Zone Multi-Range (Close-Up / Mid-Range / Long-Range SAHI) Detection Pipeline.

100% Free & Open-Source — implemented with pure OpenCV + NumPy + stdlib so it runs reliably
on any CPU or GPU without crashing if optional packages (scipy/sahi/ensemble-boxes) are absent.
"""

from __future__ import annotations

import threading
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

from quality_pipeline import upscale_small_crop
from yolo_ensemble import weighted_boxes_fusion

# Bad-weather classes trigger aggressive Stage-1 candidate recall thresholds.
_BAD_WEATHER_CONDITIONS = {"Fog/Haze", "Rain", "Storm/Low-Light", "Night Enhanced", "Glare/HDR"}


def _get_box(det: Dict[str, Any]) -> List[float]:
    raw = det.get("box") if det.get("box") is not None else det.get("bbox")
    if raw and len(raw) >= 4:
        return [float(raw[0]), float(raw[1]), float(raw[2]), float(raw[3])]
    return [0.0, 0.0, 0.0, 0.0]


def _clamp_box(bbox: List[float], w: int, h: int) -> List[float]:
    x1, y1, x2, y2 = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
    x1 = max(0.0, min(float(w - 1), x1))
    y1 = max(0.0, min(float(h - 1), y1))
    x2 = max(x1 + 1.0, min(float(w), x2))
    y2 = max(y1 + 1.0, min(float(h), y2))
    return [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)]


def _iou(a: List[float], b: List[float]) -> float:
    ax1, ay1, ax2, ay2 = a[:4]
    bx1, by1, bx2, by2 = b[:4]
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    return inter / max(1e-6, area_a + area_b - inter)


def classify_weather_condition(
    frame: np.ndarray,
    prev_frame: Optional[np.ndarray] = None,
) -> Dict[str, Any]:
    """Classify lighting and atmospheric weather condition of a BGR frame."""
    if frame is None or frame.size == 0:
        return {
            "condition": "Clear",
            "suggested_conf": 0.25,
            "mean_luma": 128.0,
            "contrast_std": 50.0,
            "dark_channel_mean": 30.0,
            "highlight_ratio": 0.0,
            "rain_streak_score": 0.0,
            "saturation_mean": 60.0,
            "recommended_filters": [],
        }

    h, w = frame.shape[:2]
    scale = min(1.0, 320.0 / max(1, max(h, w)))
    small = cv2.resize(frame, (max(16, int(w * scale)), max(16, int(h * scale)))) if scale < 1.0 else frame

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)

    mean_luma = float(np.mean(gray))
    contrast_std = float(np.std(gray))
    sat_mean = float(np.mean(hsv[:, :, 1]))
    highlight_ratio = float(np.mean(gray >= 238))
    shadow_ratio = float(np.mean(gray <= 28))

    # Downscaled dark channel mean (elevated in fog, haze, smog, dust storms)
    dc = np.min(small, axis=2)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    dc_eroded = cv2.erode(dc, kernel)
    dark_channel_mean = float(np.mean(dc_eroded))

    # Directional vertical/diagonal high-frequency streak energy for rain / snow detection
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    vert_ratio = float(np.mean(np.abs(gx)) / max(1.0, np.mean(np.abs(gy))))
    lap_var = float(cv2.Laplacian(gray, cv2.CV_32F).var())
    temporal_flicker = 0.0
    if prev_frame is not None and prev_frame.shape[:2] == frame.shape[:2]:
        prev_small = cv2.resize(prev_frame, (small.shape[1], small.shape[0]))
        prev_gray = cv2.cvtColor(prev_small, cv2.COLOR_BGR2GRAY)
        temporal_flicker = float(np.mean(cv2.absdiff(gray, prev_gray)))
    rain_streak_score = round(
        (max(0.0, vert_ratio - 1.15) * 40.0)
        + (min(40.0, lap_var / 25.0) * (1.0 if temporal_flicker > 8.0 else 0.25))
        + (min(30.0, temporal_flicker * 1.4) if temporal_flicker > 10.0 else 0.0),
        2,
    )

    condition = "Clear"
    suggested_conf = 0.25
    filters: List[str] = []

    if mean_luma < 48.0:
        condition = "Night Enhanced"
        suggested_conf = 0.14
        filters = ["night_gamma_clahe", "denoise"]
    elif mean_luma < 78.0 and (contrast_std < 50.0 or rain_streak_score > 16.0 or shadow_ratio > 0.30):
        condition = "Storm/Low-Light"
        suggested_conf = 0.15
        filters = ["night_gamma_clahe", "derain", "dehaze"]
    elif highlight_ratio > 0.14 or (mean_luma > 195.0 and highlight_ratio > 0.07):
        condition = "Glare/HDR"
        suggested_conf = 0.18
        filters = ["glare_hdr_compress"]
    elif rain_streak_score > 28.0:
        condition = "Rain"
        suggested_conf = 0.15
        filters = ["derain", "unsharp"]
    elif (dark_channel_mean > 85.0 and contrast_std < 62.0) or (
        dark_channel_mean > 105.0 and sat_mean < 85.0
    ):
        condition = "Fog/Haze"
        suggested_conf = 0.16
        filters = ["dehaze_dcp", "contrast_stretch"]
    elif contrast_std < 34.0 and mean_luma > 88.0:
        condition = "Fog/Haze"
        suggested_conf = 0.16
        filters = ["dehaze_dcp", "contrast_stretch"]

    return {
        "condition": condition,
        "suggested_conf": suggested_conf,
        "mean_luma": round(mean_luma, 1),
        "contrast_std": round(contrast_std, 1),
        "dark_channel_mean": round(dark_channel_mean, 1),
        "highlight_ratio": round(highlight_ratio, 3),
        "rain_streak_score": rain_streak_score,
        "saturation_mean": round(sat_mean, 1),
        "recommended_filters": filters,
    }


def _dehaze_dcp(frame: np.ndarray, strength: float = 1.0, t_min: float = 0.18) -> np.ndarray:
    """Fast downscaled Dark Channel Prior (DCP) atmospheric scattering dehazing."""
    h, w = frame.shape[:2]
    omega = max(0.35, min(0.95, 0.85 * strength))
    scale = min(1.0, 320.0 / max(1, max(h, w)))
    small = cv2.resize(frame, (max(16, int(w * scale)), max(16, int(h * scale)))) if scale < 1.0 else frame
    small_f = small.astype(np.float32) / 255.0

    # Dark channel on downscaled image
    min_ch = np.min(small_f, axis=2)
    k = max(5, int(min(small.shape[:2]) * 0.04) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    dark = cv2.erode(min_ch, kernel)

    # Atmospheric light A = mean of top 0.1% brightest pixels in dark channel
    flat_dark = dark.ravel()
    top_n = max(1, int(flat_dark.size * 0.001))
    top_idx = np.argpartition(flat_dark, -top_n)[-top_n:]
    flat_img = small_f.reshape(-1, 3)
    atm = np.mean(flat_img[top_idx], axis=0)
    atm = np.clip(atm, 0.55, 0.99)

    # Estimate transmission map and smooth lightly
    normed = small_f / atm[None, None, :]
    dark_norm = cv2.erode(np.min(normed, axis=2), kernel)
    trans_small = 1.0 - omega * dark_norm
    trans_small = cv2.GaussianBlur(trans_small, (0, 0), 3.0)
    trans_small = np.clip(trans_small, t_min, 1.0)

    if scale < 1.0:
        trans = cv2.resize(trans_small, (w, h), interpolation=cv2.INTER_LINEAR)
    else:
        trans = trans_small

    img_f = frame.astype(np.float32) / 255.0
    recovered = (img_f - atm[None, None, :]) / trans[:, :, None] + atm[None, None, :]
    recovered = np.clip(recovered * 255.0, 0, 255).astype(np.uint8)

    # Gentle dynamic contrast stretch per channel
    out = recovered.copy()
    for c in range(3):
        lo, hi = np.percentile(out[:, :, c], (1.0, 99.0))
        if hi - lo > 18:
            stretched = (out[:, :, c].astype(np.float32) - lo) * (255.0 / (hi - lo))
            out[:, :, c] = np.clip(0.65 * stretched + 0.35 * out[:, :, c], 0, 255).astype(np.uint8)
    return out


def _derain_filter(
    frame: np.ndarray,
    prev_frame: Optional[np.ndarray] = None,
    strength: float = 1.0,
) -> np.ndarray:
    """Directional bilateral + median rain/snow streak cleaner with optional temporal consistency."""
    # Directional smoothing across thin vertical rain streaks
    d = max(5, min(9, int(5 + 3 * strength)))
    sigma_c = float(28.0 + 26.0 * strength)
    sigma_s = float(22.0 + 18.0 * strength)
    denoised = cv2.bilateralFilter(frame, d=d, sigmaColor=sigma_c, sigmaSpace=sigma_s)
    med = cv2.medianBlur(denoised, 3)
    out = cv2.addWeighted(denoised, 0.72, med, 0.28, 0.0)

    if prev_frame is not None and prev_frame.shape[:2] == frame.shape[:2]:
        # Suppress bright thin single-frame rain/snow streaks via temporal median blend
        diff = cv2.absdiff(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), cv2.cvtColor(prev_frame, cv2.COLOR_BGR2GRAY))
        streak_mask = (diff > 28).astype(np.float32)
        # Only suppress isolated high-frequency streaks, preserve large moving bodies
        streak_mask = cv2.GaussianBlur(streak_mask, (3, 3), 0)
        blend_w = np.clip(0.32 * strength * streak_mask, 0.0, 0.45)[:, :, None]
        out_f = out.astype(np.float32) * (1.0 - blend_w) + prev_frame.astype(np.float32) * blend_w
        out = np.clip(out_f, 0, 255).astype(np.uint8)

    # Restore crisp object edges
    blur = cv2.GaussianBlur(out, (0, 0), 1.0)
    return cv2.addWeighted(out, 1.0 + 0.22 * min(1.5, strength), blur, -0.22 * min(1.5, strength), 0.0)


def _enhance_night_storm(frame: np.ndarray, strength: float = 1.0) -> np.ndarray:
    """Adaptive gamma/log brightening + LAB CLAHE + edge-preserving denoise + unsharp mask."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    mean_l = max(4.0, float(np.mean(gray)))
    # Choose gamma to bring dark scenes toward readable mid-luminance without blowing highlights
    target = 112.0 + 18.0 * min(1.0, strength)
    gamma = float(np.clip(np.log(target / 255.0) / np.log(mean_l / 255.0), 0.38, 0.92))
    lut = np.array([((i / 255.0) ** gamma) * 255.0 for i in range(256)], dtype=np.uint8)
    bright = cv2.LUT(frame, lut)

    # CLAHE in LAB color space
    lab = cv2.cvtColor(bright, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=float(2.0 + 1.4 * min(1.5, strength)), tileGridSize=(8, 8))
    l_ch = clahe.apply(l_ch)
    out = cv2.cvtColor(cv2.merge((l_ch, a_ch, b_ch)), cv2.COLOR_LAB2BGR)

    # Fast edge-preserving denoise (fastNlMeans for small/medium frames, bilateral for 4K)
    h, w = out.shape[:2]
    if max(h, w) <= 1280:
        out = cv2.fastNlMeansDenoisingColored(
            out,
            None,
            h=float(3.5 + 3.0 * min(1.5, strength)),
            hColor=float(3.5 + 3.0 * min(1.5, strength)),
            templateWindowSize=5,
            searchWindowSize=15,
        )
    else:
        out = cv2.bilateralFilter(out, d=5, sigmaColor=42, sigmaSpace=35)

    blur = cv2.GaussianBlur(out, (0, 0), 1.2)
    return cv2.addWeighted(out, 1.25, blur, -0.25, 0.0)


def _compress_glare_hdr(frame: np.ndarray, strength: float = 1.0) -> np.ndarray:
    """HDR-like dynamic range compression to suppress headlights, sun glare, and wet reflections."""
    img_f = frame.astype(np.float32) / 255.0
    # Smooth highlight roll-off (Reinhard-inspired tone compression)
    alpha = 0.65 + 0.55 * min(1.5, strength)
    compressed = (img_f * (1.0 + img_f * 0.15)) / (1.0 + alpha * np.maximum(0.0, img_f - 0.55))
    compressed = np.clip(compressed * 255.0, 0, 255).astype(np.uint8)

    # Lift shadowed faces backlit against harsh sun/headlights
    lab = cv2.cvtColor(compressed, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    l_ch = cv2.addWeighted(l_ch, 0.55, clahe.apply(l_ch), 0.45, 0.0)
    return cv2.cvtColor(cv2.merge((l_ch, a_ch, b_ch)), cv2.COLOR_LAB2BGR)


def restore_all_weather(
    frame: np.ndarray,
    weather_info: Optional[Dict[str, Any]] = None,
    mode: str = "auto",
    strength: float = 1.0,
    prev_frame: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, Dict[str, Any]]:
    """Restore a frame according to live weather classification and operator mode.

    mode: "off" | "auto" | "storm_extreme"
    """
    norm_mode = (mode or "auto").strip().lower()
    str_val = max(0.1, min(2.0, float(strength or 1.0)))
    info = weather_info or classify_weather_condition(frame, prev_frame=prev_frame)
    condition = str(info.get("condition", "Clear"))

    if norm_mode == "off":
        return frame, {
            **info,
            "mode": "off",
            "applied_filters": [],
            "restored": False,
            "suggested_conf": 0.25,
        }

    out = frame.copy()
    applied: List[str] = []

    if norm_mode == "storm_extreme":
        # Force maximum atmospheric clearing, rain removal, and low-light visibility boost
        out = _derain_filter(out, prev_frame=prev_frame, strength=max(1.15, str_val))
        applied.append("derain_extreme")
        out = _dehaze_dcp(out, strength=max(1.1, str_val), t_min=0.16)
        applied.append("dehaze_dcp_extreme")
        if float(info.get("mean_luma", 128.0)) < 115.0:
            out = _enhance_night_storm(out, strength=max(1.0, str_val))
            applied.append("night_gamma_clahe")
        if float(info.get("highlight_ratio", 0.0)) > 0.08:
            out = _compress_glare_hdr(out, strength=str_val)
            applied.append("glare_hdr_compress")
        return out, {
            **info,
            "mode": "storm_extreme",
            "condition": condition if condition != "Clear" else "Storm/Extreme",
            "applied_filters": applied,
            "restored": True,
            "suggested_conf": 0.14,
        }

    # Auto-Weather Mode: apply targeted restoration only when needed
    if condition == "Fog/Haze":
        out = _dehaze_dcp(out, strength=str_val, t_min=0.18)
        applied.append("dehaze_dcp")
    elif condition == "Rain":
        out = _derain_filter(out, prev_frame=prev_frame, strength=str_val)
        applied.append("derain")
    elif condition == "Storm/Low-Light":
        out = _enhance_night_storm(out, strength=str_val)
        out = _derain_filter(out, prev_frame=prev_frame, strength=str_val * 0.75)
        out = _dehaze_dcp(out, strength=str_val * 0.75, t_min=0.20)
        applied.extend(["night_gamma_clahe", "derain", "dehaze_dcp"])
    elif condition == "Night Enhanced":
        out = _enhance_night_storm(out, strength=str_val)
        applied.append("night_gamma_clahe")
    elif condition == "Glare/HDR":
        out = _compress_glare_hdr(out, strength=str_val)
        applied.append("glare_hdr_compress")

    return out, {
        **info,
        "mode": "auto",
        "applied_filters": applied,
        "restored": len(applied) > 0,
    }


class FrameStabilizer:
    """Lightweight per-camera digital image stabilizer using cv2.phaseCorrelate (clamped ±24px)."""

    def __init__(self, max_shift_px: float = 24.0) -> None:
        self.max_shift_px = float(max_shift_px)
        self._prev_gray: Dict[str, np.ndarray] = {}
        self._lock = threading.Lock()

    def stabilize(self, camera_id: str, frame: np.ndarray) -> Tuple[np.ndarray, Dict[str, float]]:
        if frame is None or frame.size == 0:
            return frame, {"dx": 0.0, "dy": 0.0, "applied": 0.0}
        h, w = frame.shape[:2]
        scale = min(1.0, 320.0 / max(1, max(h, w)))
        small = cv2.resize(frame, (max(32, int(w * scale)), max(32, int(h * scale)))) if scale < 1.0 else frame
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32)

        with self._lock:
            prev = self._prev_gray.get(camera_id)
            self._prev_gray[camera_id] = gray

        if prev is None or prev.shape != gray.shape:
            return frame, {"dx": 0.0, "dy": 0.0, "applied": 0.0}

        try:
            hann = cv2.createHanningWindow((gray.shape[1], gray.shape[0]), cv2.CV_32F)
            (dx_s, dy_s), response = cv2.phaseCorrelate(prev, gray, hann)
            if response < 0.12:
                return frame, {"dx": 0.0, "dy": 0.0, "applied": 0.0}
            inv_s = 1.0 / max(1e-4, scale)
            dx = float(np.clip(-dx_s * inv_s, -self.max_shift_px, self.max_shift_px))
            dy = float(np.clip(-dy_s * inv_s, -self.max_shift_px, self.max_shift_px))
            if abs(dx) < 0.75 and abs(dy) < 0.75:
                return frame, {"dx": 0.0, "dy": 0.0, "applied": 0.0}
            mat = np.float32([[1.0, 0.0, dx], [0.0, 1.0, dy]])
            shifted = cv2.warpAffine(frame, mat, (w, h), borderMode=cv2.BORDER_REPLICATE)
            return shifted, {"dx": round(dx, 2), "dy": round(dy, 2), "applied": 1.0}
        except Exception:
            return frame, {"dx": 0.0, "dy": 0.0, "applied": 0.0}


def class_aware_soft_nms(
    detections: List[Dict[str, Any]],
    iou_thr: float = 0.50,
    sigma: float = 0.50,
    score_thr: float = 0.14,
) -> List[Dict[str, Any]]:
    """Class-Aware Soft-NMS with Gaussian confidence decay.

    Unlike hard NMS, overlapping objects/people in crowds or group photos keep reduced
    scores rather than being abruptly deleted, preventing missed detections.
    """
    if not detections:
        return []

    by_class: Dict[str, List[Dict[str, Any]]] = {}
    for d in detections:
        key = str(d.get("label", d.get("name", "object"))).strip().lower()
        item = dict(d)
        item["confidence"] = float(item.get("confidence", 0.0))
        by_class.setdefault(key, []).append(item)

    kept: List[Dict[str, Any]] = []
    denom = max(1e-4, float(sigma))
    for _cls, items in by_class.items():
        pool = [dict(x) for x in items]
        while pool:
            best_idx = max(range(len(pool)), key=lambda i: pool[i]["confidence"])
            best = pool.pop(best_idx)
            if best["confidence"] < score_thr:
                break
            kept.append(best)
            best_box = _get_box(best)
            if best_box == [0.0, 0.0, 0.0, 0.0]:
                continue
            next_pool: List[Dict[str, Any]] = []
            for cand in pool:
                cbox = _get_box(cand)
                if cbox != [0.0, 0.0, 0.0, 0.0]:
                    ov = _iou(best_box, cbox)
                    if ov >= iou_thr * 0.65:
                        # Gaussian Soft-NMS decay preserves true overlapping entities (e.g. IoU ~0.45)
                        decay = float(np.exp(-(ov * ov) / denom))
                        cand["confidence"] = round(cand["confidence"] * decay, 4)
                if cand["confidence"] >= score_thr:
                    next_pool.append(cand)
            pool = next_pool

    kept.sort(key=lambda d: float(d.get("confidence", 0.0)), reverse=True)
    return kept


def classify_visibility_badge(
    det: Dict[str, Any],
    all_dets: List[Dict[str, Any]],
    frame_w: int,
    frame_h: int,
    upscaled: bool = False,
) -> Tuple[str, str]:
    """Classify detection visibility tag and formatted confidence badge string."""
    conf = float(det.get("confidence", 0.0))
    pct = max(0, min(100, int(round(conf * 100.0))))
    bbox = _get_box(det)
    x1, y1, x2, y2 = bbox
    bw = max(0.0, x2 - x1)
    bh = max(0.0, y2 - y1)

    is_edge_cut = (
        x1 <= 4.0
        or y1 <= 4.0
        or x2 >= max(5.0, float(frame_w) - 4.0)
        or y2 >= max(5.0, float(frame_h) - 4.0)
    )
    aspect = bh / max(1.0, bw)
    is_occluded = bool(det.get("occluded", False)) or is_edge_cut
    if not is_occluded and all_dets:
        for other in all_dets:
            if other is det:
                continue
            obox = _get_box(other)
            if obox != [0.0, 0.0, 0.0, 0.0] and _iou(bbox, obox) >= 0.25:
                is_occluded = True
                break
    if not is_occluded and str(det.get("label", "")).lower() == "person" and aspect < 1.25:
        is_occluded = True

    if upscaled or bool(det.get("upscaled", False)) or (min(bw, bh) > 0 and min(bw, bh) < 56.0):
        tag = "Long-Range Upscaled"
    elif is_occluded:
        tag = "Partial/Occluded"
    else:
        tag = "Clear"

    return tag, f"{pct}% • {tag}"


def _make_tiles(w: int, h: int, tile_size: int, overlap: float = 0.25) -> List[Tuple[int, int, int, int]]:
    stride = max(64, int(tile_size * (1.0 - overlap)))
    xs = list(range(0, max(1, w - tile_size + 1), stride))
    ys = list(range(0, max(1, h - tile_size + 1), stride))
    if not xs or xs[-1] + tile_size < w:
        xs.append(max(0, w - tile_size))
    if not ys or ys[-1] + tile_size < h:
        ys.append(max(0, h - tile_size))
    tiles: List[Tuple[int, int, int, int]] = []
    for y in ys:
        for x in xs:
            tiles.append((x, y, min(w, x + tile_size), min(h, y + tile_size)))
    return tiles


def _filter_zone(dets: List[Dict[str, Any]], w: int, h: int, zone: str) -> List[Dict[str, Any]]:
    frame_area = max(1.0, float(w * h))
    out: List[Dict[str, Any]] = []
    for d in dets:
        bbox = _get_box(d)
        bw = max(0.0, bbox[2] - bbox[0])
        bh = max(0.0, bbox[3] - bbox[1])
        ratio = (bw * bh) / frame_area
        item = dict(d)
        if ratio >= 0.16:
            item.setdefault("range_zone", "close_up")
        elif ratio >= 0.015:
            item.setdefault("range_zone", "mid_range")
        else:
            item.setdefault("range_zone", "long_range")
        if zone == "all_ranges" or item["range_zone"] == zone:
            out.append(item)
    return out


def run_three_zone_detection(
    frame: np.ndarray,
    predict_fn: Callable[[np.ndarray, float], List[Dict[str, Any]]],
    conf: float = 0.25,
    iou_thr: float = 0.50,
    range_priority: str = "all_ranges",
    precision_mode: str = "balanced",
    enable_tta: bool = False,
    weather_condition: str = "Clear",
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Run 3-Zone Multi-Range Detection:
      - Zone 1: Close-Up full frame with relaxed edge-boundary handling
      - Zone 2: Mid-Range native/high-res pass (+ optional h-flip TTA)
      - Zone 3: Long-Range SAHI overlapping tiling + Stage-2 crop-and-upscale verification
    """
    if frame is None or frame.size == 0:
        return [], {"zones_run": [], "tiles": 0, "stage2_verified": 0}

    h, w = frame.shape[:2]
    norm_range = (range_priority or "all_ranges").strip().lower()
    norm_prec = (precision_mode or "balanced").strip().lower()
    is_ultra = norm_prec == "ultra_accurate"
    bad_weather = weather_condition in _BAD_WEATHER_CONDITIONS

    # Sensitive Stage-1 candidate recall during bad weather or ultra-accurate mode
    stage1_conf = float(conf)
    if bad_weather:
        stage1_conf = min(stage1_conf, 0.16)
    elif is_ultra:
        stage1_conf = min(stage1_conf, 0.18)
    stage1_conf = max(0.10, min(0.85, stage1_conf))

    by_model: Dict[str, List[Dict[str, Any]]] = {}
    weight_map: Dict[str, float] = {}
    zones_run: List[str] = []
    tile_count = 0

    # Zone 1 & Zone 2: Full-frame detection (covers Close-Up 0.5-3m & Mid-Range 3-15m)
    if norm_range in {"all_ranges", "close_up", "mid_range"}:
        full_dets = predict_fn(frame, stage1_conf) or []
        norm_full: List[Dict[str, Any]] = []
        for d in full_dets:
            nd = dict(d)
            nd["box"] = _clamp_box(_get_box(nd), w, h)
            norm_full.append(nd)
        by_model["zone_full"] = norm_full
        weight_map["zone_full"] = 1.15
        zones_run.extend(["close_up", "mid_range"] if norm_range == "all_ranges" else [norm_range])

        # Optional Test-Time Augmentation (horizontal flip) in Ultra-Accurate or explicit TTA
        if enable_tta or is_ultra:
            flipped = cv2.flip(frame, 1)
            flip_dets = predict_fn(flipped, stage1_conf) or []
            unflipped: List[Dict[str, Any]] = []
            for d in flip_dets:
                b = _get_box(d)
                nd = dict(d)
                nd["box"] = _clamp_box([w - b[2], b[1], w - b[0], b[3]], w, h)
                nd["tta_match"] = True
                unflipped.append(nd)
            if unflipped:
                by_model["zone_tta"] = unflipped
                weight_map["zone_tta"] = 0.95

    # Zone 3: Long-Range SAHI overlapping tiling
    should_tile = norm_range == "long_range" or (
        norm_range == "all_ranges" and (is_ultra or max(w, h) >= 1280)
    )
    if should_tile and max(w, h) >= 640:
        tile_size = 640 if max(w, h) <= 1920 else 960
        tiles = _make_tiles(w, h, tile_size=tile_size, overlap=0.25)
        # Keep latency bounded in real-time balanced mode
        max_tiles = 12 if is_ultra or norm_range == "long_range" else 6
        tile_dets: List[Dict[str, Any]] = []
        for x1, y1, x2, y2 in tiles[:max_tiles]:
            crop = frame[y1:y2, x1:x2]
            if crop.size == 0:
                continue
            tile_count += 1
            preds = predict_fn(crop, stage1_conf) or []
            for d in preds:
                b = _get_box(d)
                nd = dict(d)
                nd["box"] = _clamp_box(
                    [b[0] + x1, b[1] + y1, b[2] + x1, b[3] + y1],
                    w,
                    h,
                )
                nd["from_sahi"] = True
                tile_dets.append(nd)
        if tile_dets:
            by_model["zone_sahi"] = tile_dets
            weight_map["zone_sahi"] = 0.90
        zones_run.append("long_range_sahi")

    if not by_model:
        return [], {"zones_run": zones_run, "tiles": tile_count, "stage2_verified": 0}

    # Fuse multi-zone & TTA detections using WBF, then apply Class-Aware Soft-NMS
    if len(by_model) > 1:
        fused = weighted_boxes_fusion(by_model, weights=weight_map, iou_thr=0.52, skip_box_thr=stage1_conf)
    else:
        fused = [dict(x) for x in next(iter(by_model.values()))]

    # Normalize box keys & apply Soft-NMS
    norm_fused: List[Dict[str, Any]] = []
    for d in fused:
        nd = dict(d)
        nd["box"] = _clamp_box(_get_box(nd), w, h)
        if "confidence" not in nd:
            nd["confidence"] = float(nd.get("score", 0.0))
        norm_fused.append(nd)

    merged = class_aware_soft_nms(
        norm_fused,
        iou_thr=iou_thr,
        sigma=0.50,
        score_thr=stage1_conf,
    )

    # Stage-2 Crop-and-Upscale verification for tiny (< 60 px) or borderline (< 0.30) candidates
    stage2_verified = 0
    final_dets: List[Dict[str, Any]] = []
    max_s2 = 6 if is_ultra else 3
    for d in merged:
        b = _get_box(d)
        x1, y1, x2, y2 = [int(round(v)) for v in b]
        bw, bh = max(1, x2 - x1), max(1, y2 - y1)
        dconf = float(d.get("confidence", 0.0))
        needs_s2 = (
            stage2_verified < max_s2
            and (min(bw, bh) < 60 or dconf < 0.30)
            and (is_ultra or bad_weather or norm_range == "long_range")
        )
        if needs_s2:
            stage2_verified += 1
            pad_x = max(8, int(bw * 0.45))
            pad_y = max(8, int(bh * 0.45))
            px1, py1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
            px2, py2 = min(w, x2 + pad_x), min(h, y2 + pad_y)
            crop = frame[py1:py2, px1:px2]
            if crop.size > 0:
                up_crop, was_up = upscale_small_crop(crop, min_dim=96)
                re_preds = predict_fn(up_crop, max(0.14, stage1_conf)) or []
                target_lbl = str(d.get("label", d.get("name", ""))).strip().lower()
                best_match_conf = 0.0
                for rp in re_preds:
                    rlbl = str(rp.get("label", rp.get("name", ""))).strip().lower()
                    if rlbl == target_lbl:
                        best_match_conf = max(best_match_conf, float(rp.get("confidence", 0.0)))
                if best_match_conf > 0.0:
                    d["confidence"] = round(min(0.99, max(dconf, 0.5 * dconf + 0.5 * best_match_conf)), 4)
                    d["upscaled"] = bool(was_up)
                    d["stage2_verified"] = True
                elif dconf < max(0.20, float(conf) * 0.85):
                    # Borderline false candidate rejected by Stage-2 verifier
                    continue
        final_dets.append(d)

    # Filter to requested range band (keep close-up/mid-range/long-range tags attached)
    filtered = _filter_zone(final_dets, w, h, norm_range)
    for d in filtered:
        tag, badge = classify_visibility_badge(d, filtered, w, h, upscaled=bool(d.get("upscaled", False)))
        d["visibility_tag"] = tag
        d["visibility_badge"] = badge

    meta = {
        "zones_run": zones_run,
        "tiles": tile_count,
        "stage1_conf": round(stage1_conf, 3),
        "stage2_verified": stage2_verified,
        "precision_mode": norm_prec,
        "range_priority": norm_range,
        "tta_enabled": bool(enable_tta or is_ultra),
        "weather_condition": weather_condition,
    }
    return filtered, meta
