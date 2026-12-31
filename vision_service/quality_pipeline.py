#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — 4K / 3K SAHI Tiling & Adaptive Low-Quality Restoration Pipeline
====================================================================================
100% Free & Open-Source (OpenCV + NumPy). Supports:
  * Resolution tiers: 4K (3840x2160+), 3K, 2K, HD, SD, LOW-RES
  * Adaptive Low-Light Enhancement (gamma correction + LAB-space CLAHE)
  * Denoising & De-blurring (fast bilateral or NLM + adaptive unsharp masking)
  * Auto Super-Resolution Upscaling for tiny crops (<60x60 px via Lanczos4 + detail sharpen)
  * Multi-Scale SAHI Overlapping Tiling + Class-Aware NMS for 3K/4K images & group photos
  * Resolution-scaled bounding boxes, readable labels, and quality badge HUD rendering
"""

from __future__ import annotations

from typing import Any, Callable


def assess_image_quality(frame: Any) -> dict[str, Any]:
    """Evaluates resolution, brightness, and Laplacian sharpness of an image/frame."""
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    if frame is None or getattr(frame, "size", 0) == 0:
        return {
            "width": 0,
            "height": 0,
            "resolution_tier": "LOW-RES",
            "brightness": 0.0,
            "blur_score": 0.0,
            "needs_enhancement": False,
            "quality_badge": "INVALID",
            "reasons": ["empty_frame"],
        }

    h, w = frame.shape[:2]
    max_dim = max(w, h)
    if max_dim >= 3600:
        tier = "4K"
    elif max_dim >= 2600:
        tier = "3K"
    elif max_dim >= 2000:
        tier = "2K"
    elif max_dim >= 1200:
        tier = "HD"
    elif max_dim >= 640:
        tier = "SD"
    else:
        tier = "LOW-RES"

    # Measure brightness/blur on a downscaled copy for fast O(1) cost even on 4K inputs
    scale = min(1.0, 640.0 / max(1, max_dim))
    probe = cv2.resize(frame, (max(1, int(w * scale)), max(1, int(h * scale)))) if scale < 1.0 else frame
    gray = cv2.cvtColor(probe, cv2.COLOR_BGR2GRAY) if probe.ndim == 3 else probe
    brightness = float(np.mean(gray))
    blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())

    reasons: list[str] = []
    if brightness < 75.0:
        reasons.append("low_light")
    elif brightness > 215.0:
        reasons.append("overexposed")
    if blur_score < 85.0:
        reasons.append("soft_or_blurry")
    if tier == "LOW-RES":
        reasons.append("low_resolution")

    needs = bool(reasons)
    badge = f"{tier} · Enhanced" if needs else tier
    return {
        "width": int(w),
        "height": int(h),
        "resolution_tier": tier,
        "brightness": round(brightness, 1),
        "blur_score": round(blur_score, 1),
        "needs_enhancement": needs,
        "quality_badge": badge,
        "reasons": reasons,
    }


def enhance_low_quality(frame: Any, quality_info: dict[str, Any] | None = None, fast_mode: bool = False) -> tuple[Any, list[str]]:
    """Adaptively restores dark, shadowy, grainy, or blurry frames before inference."""
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    if frame is None or getattr(frame, "size", 0) == 0:
        return frame, []

    info = quality_info or assess_image_quality(frame)
    reasons = set(info.get("reasons") or [])
    if not reasons:
        return frame, []

    out = frame.copy()
    applied: list[str] = []

    # 1. Low-light / backlit gamma + LAB CLAHE
    if "low_light" in reasons:
        brightness = max(10.0, float(info.get("brightness", 50.0)))
        gamma = min(1.8, max(1.15, 115.0 / brightness))
        lut = np.array([((i / 255.0) ** (1.0 / gamma)) * 255 for i in range(256)], dtype="uint8")
        out = cv2.LUT(out, lut)
        lab = cv2.cvtColor(out, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
        l_ch = clahe.apply(l_ch)
        out = cv2.cvtColor(cv2.merge((l_ch, a_ch, b_ch)), cv2.COLOR_LAB2BGR)
        applied.append(f"gamma_{gamma:.2f}+clahe")
    elif "overexposed" in reasons:
        lut = np.array([((i / 255.0) ** 1.25) * 255 for i in range(256)], dtype="uint8")
        out = cv2.LUT(out, lut)
        applied.append("highlight_recovery")

    # 2. Denoise + Adaptive Unsharp Masking
    if "soft_or_blurry" in reasons:
        if fast_mode:
            out = cv2.bilateralFilter(out, d=5, sigmaColor=40, sigmaSpace=40)
            applied.append("bilateral_denoise")
        else:
            max_dim = max(out.shape[0], out.shape[1])
            if max_dim <= 1600:
                out = cv2.fastNlMeansDenoisingColored(out, None, 6, 6, 7, 15)
                applied.append("nlm_denoise")
            else:
                out = cv2.bilateralFilter(out, d=5, sigmaColor=35, sigmaSpace=35)
                applied.append("bilateral_denoise")

        blurred = cv2.GaussianBlur(out, (0, 0), 1.4)
        out = cv2.addWeighted(out, 1.45, blurred, -0.45, 0)
        applied.append("unsharp_mask")

    # 3. Upscale very small frames slightly for better detector recall
    if "low_resolution" in reasons and max(out.shape[0], out.shape[1]) < 640:
        scale = 640.0 / max(1, max(out.shape[0], out.shape[1]))
        out = cv2.resize(out, (int(out.shape[1] * scale), int(out.shape[0] * scale)), interpolation=cv2.INTER_LANCZOS4)
        applied.append(f"upscale_{scale:.1f}x")

    return out, applied


def upscale_small_crop(crop: Any, min_dim: int = 96, trigger_below: int = 60) -> tuple[Any, bool]:
    """Automatically upscales tiny crops (<60x60 px) using Lanczos4 + crisp edge sharpening."""
    import cv2  # type: ignore

    if crop is None or getattr(crop, "size", 0) == 0:
        return crop, False
    h, w = crop.shape[:2]
    if min(w, h) >= trigger_below:
        return crop, False
    scale = max(2.0, float(min_dim) / max(1.0, float(min(w, h))))
    nw = max(1, int(w * scale))
    nh = max(1, int(h * scale))
    up = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_LANCZOS4)
    blur = cv2.GaussianBlur(up, (0, 0), 1.0)
    up = cv2.addWeighted(up, 1.35, blur, -0.35, 0)
    return up, True


def _box_iou(a: list[float], b: list[float]) -> float:
    x1 = max(a[0], b[0])
    y1 = max(a[1], b[1])
    x2 = min(a[2], b[2])
    y2 = min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    aa = max(1.0, (a[2] - a[0]) * (a[3] - a[1]))
    ab = max(1.0, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (aa + ab - inter)


def merge_nms(items: list[dict[str, Any]], iou_thresh: float = 0.45) -> list[dict[str, Any]]:
    """Class-aware Non-Maximum Suppression across SAHI overlapping tiles."""
    ordered = sorted(items, key=lambda d: float(d.get("confidence", 0.0)), reverse=True)
    kept: list[dict[str, Any]] = []
    for cand in ordered:
        cbox = cand.get("box") or [0, 0, 0, 0]
        clabel = str(cand.get("label", "")).lower()
        duplicate = False
        for k in kept:
            if str(k.get("label", "")).lower() == clabel and _box_iou(cbox, k.get("box") or [0, 0, 0, 0]) >= iou_thresh:
                duplicate = True
                break
        if not duplicate:
            kept.append(cand)
    return kept


def detect_with_sahi_tiling(
    frame: Any,
    predict_fn: Callable[[Any, float], list[dict[str, Any]]],
    conf: float = 0.25,
    iou_thresh: float = 0.45,
    tile_size: int = 960,
    overlap: float = 0.20,
    force_tiling: bool = False,
) -> tuple[list[dict[str, Any]], int]:
    """
    Runs global full-frame detection plus overlapping SAHI tiles automatically on 3K/4K/high-res frames.
    Returns (merged_detections, tiles_scanned).
    """
    if frame is None or getattr(frame, "size", 0) == 0:
        return [], 0

    h, w = frame.shape[:2]
    all_dets: list[dict[str, Any]] = list(predict_fn(frame, conf))
    tiles_scanned = 1

    should_tile = force_tiling or max(w, h) >= 1800
    if not should_tile:
        return merge_nms(all_dets, iou_thresh=iou_thresh), tiles_scanned

    tw = min(w, tile_size)
    th = min(h, tile_size)
    step_x = max(128, int(tw * (1.0 - overlap)))
    step_y = max(128, int(th * (1.0 - overlap)))

    ys = list(range(0, max(1, h - th + 1), step_y))
    if ys[-1] + th < h:
        ys.append(max(0, h - th))
    xs = list(range(0, max(1, w - tw + 1), step_x))
    if xs[-1] + tw < w:
        xs.append(max(0, w - tw))

    # Guard against runaway tile counts on extreme panoramas
    max_tiles = 12
    for y0 in ys:
        for x0 in xs:
            if tiles_scanned >= max_tiles + 1:
                break
            x1 = min(w, x0 + tw)
            y1 = min(h, y0 + th)
            tile = frame[y0:y1, x0:x1]
            if tile.size == 0:
                continue
            tile_dets = predict_fn(tile, conf)
            for td in tile_dets:
                b = td.get("box") or [0, 0, 0, 0]
                shifted = dict(td)
                shifted["box"] = [
                    round(float(b[0]) + x0, 1),
                    round(float(b[1]) + y0, 1),
                    round(float(b[2]) + x0, 1),
                    round(float(b[3]) + y0, 1),
                ]
                all_dets.append(shifted)
            tiles_scanned += 1

    return merge_nms(all_dets, iou_thresh=iou_thresh), tiles_scanned


DEFAULT_CATEGORY_BGR: dict[str, tuple[int, int, int]] = {
    "person": (246, 130, 59),
    "animal": (129, 185, 16),
    "product": (11, 158, 245),
    "hardware_tech": (247, 85, 168),
    "vehicle": (212, 182, 6),
    "tool": (8, 179, 234),
    "unknown": (68, 68, 239),
}


def draw_scaled_annotations(
    frame: Any,
    annotations: list[dict[str, Any]],
    quality_badge: str = "HD",
    category_colors: dict[str, tuple[int, int, int]] | None = None,
) -> Any:
    """Draws crisp resolution-scaled bounding boxes, labels & top-left quality badge."""
    import cv2  # type: ignore

    if frame is None or getattr(frame, "size", 0) == 0:
        return frame

    out = frame.copy()
    h, w = out.shape[:2]
    scale = max(0.55, min(2.4, max(w, h) / 1100.0))
    thickness = max(2, int(round(2.6 * scale)))
    font_scale = max(0.45, 0.58 * scale)
    font_thick = max(1, int(round(1.6 * scale)))
    cmap = category_colors or DEFAULT_CATEGORY_BGR

    for ann in annotations:
        box = ann.get("box") or [0, 0, 0, 0]
        x1, y1, x2, y2 = [int(round(float(v))) for v in box]
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w - 1, x2), min(h - 1, y2)
        if x2 <= x1 or y2 <= y1:
            continue

        cat_key = str(ann.get("category_key") or ann.get("category") or "unknown").lower()
        color = cmap.get(cat_key, cmap.get("unknown", (68, 68, 239)))
        cv2.rectangle(out, (x1, y1), (x2, y2), color, thickness)

        name = str(ann.get("name") or ann.get("label") or "Unknown")
        eid = str(ann.get("entity_id") or "")
        role = str(ann.get("role_or_subcategory") or "")
        conf = float(ann.get("confidence", 0.0))
        parts = [name]
        if eid and eid not in ("N/A", "UNKNOWN"):
            parts.append(eid)
        if role:
            parts.append(role)
        parts.append(f"{int(round(conf * 100))}%")
        caption = " | ".join(parts)

        (tw, th), _ = cv2.getTextSize(caption, cv2.FONT_HERSHEY_SIMPLEX, font_scale, font_thick)
        pad = max(4, int(6 * scale))
        top_y = max(0, y1 - th - pad * 2)
        cv2.rectangle(out, (x1, top_y), (min(w - 1, x1 + tw + pad * 2), top_y + th + pad * 2), color, -1)
        cv2.putText(
            out,
            caption,
            (x1 + pad, top_y + th + pad),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            (255, 255, 255),
            font_thick,
            cv2.LINE_AA,
        )

    # Top-left quality badge
    badge_text = f"QUALITY: {quality_badge}"
    (bw, bh), _ = cv2.getTextSize(badge_text, cv2.FONT_HERSHEY_SIMPLEX, font_scale * 0.9, font_thick)
    pad = max(6, int(8 * scale))
    cv2.rectangle(out, (pad, pad), (pad + bw + pad * 2, pad + bh + pad * 2), (18, 24, 38), -1)
    cv2.rectangle(out, (pad, pad), (pad + bw + pad * 2, pad + bh + pad * 2), (56, 189, 248), max(1, thickness - 1))
    cv2.putText(
        out,
        badge_text,
        (pad * 2, pad + bh + pad),
        cv2.FONT_HERSHEY_SIMPLEX,
        font_scale * 0.9,
        (226, 232, 240),
        font_thick,
        cv2.LINE_AA,
    )
    return out
