#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — PDF & CV Portrait + Structured Field Extractor
====================================================================
Uses `pypdf` (already installed in .venv312) + OpenCV + NumPy to extract:
  * All text across pages
  * Heuristic person fields (full_name, member_id, email, phone, role, department)
  * Candidate PPE / compliance rule lines
  * Embedded portrait/ID images (up to 6, skipping tiny icons < 48x48)
    with live photo quality checks and InsightFace recognition matches.
"""

from __future__ import annotations

import base64
import io
import re
from typing import Any


_RULE_KEYWORDS = (
    "helmet",
    "hard hat",
    "vest",
    "high-vis",
    "mask",
    "gloves",
    "goggles",
    "safety glasses",
    "boots",
    "phone",
    "mobile",
    "food",
    "prohibited",
    "required",
    "must wear",
    "no entry",
    "ppe",
    "attendance",
    "late",
    "absent",
)

_ID_PATTERNS = [
    re.compile(r"(?:SAP|Roll|Emp(?:loyee)?|Student|ID|Reg(?:istration)?)\s*(?:No\.?|Number|#|:)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-_]{2,20})", re.I),
]
_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
_PHONE_RE = re.compile(r"(?:\+?\d[\d\s\-()]{7,18}\d)")
_NAME_LABEL_RE = re.compile(r"^(?:full\s*)?name\s*[:\-]\s*(.+)$", re.I)
_DEPT_LABEL_RE = re.compile(r"^(?:dept\.?|department|faculty|branch|group|class|section)\s*[:\-]\s*(.+)$", re.I)


def _infer_role(text: str) -> str:
    low = text.lower()
    if any(k in low for k in ("worker", "technician", "operator", "contractor", "labour", "labor", "site staff")):
        return "worker"
    if any(k in low for k in ("student", "semester", "roll no", "sap id", "bscs", "bsse", "undergraduate", "bachelor")):
        return "student"
    if any(k in low for k in ("visitor", "guest")):
        return "visitor"
    if any(k in low for k in ("manager", "engineer", "employee", "staff", "officer", "director", "faculty", "hr ", "payroll")):
        return "staff"
    return "student"


def _parse_fields_and_rules(full_text: str) -> tuple[dict[str, str], list[str]]:
    lines = [ln.strip() for ln in full_text.splitlines() if ln.strip()]

    full_name = ""
    member_id = ""
    department = ""
    email_match = _EMAIL_RE.search(full_text)
    email = email_match.group(0) if email_match else ""
    phone_match = _PHONE_RE.search(full_text)
    phone = phone_match.group(0).strip() if phone_match else ""

    for ln in lines[:60]:
        if not full_name:
            m = _NAME_LABEL_RE.match(ln)
            if m:
                full_name = m.group(1).strip()[:80]
        if not department:
            m = _DEPT_LABEL_RE.match(ln)
            if m:
                department = m.group(1).strip()[:80]
        if not member_id:
            for pat in _ID_PATTERNS:
                m = pat.search(ln)
                if m:
                    candidate = m.group(1).strip()
                    if any(ch.isdigit() for ch in candidate):
                        member_id = candidate[:32]
                        break

    # Fallback: first short clean title-like line that isn't a header keyword
    if not full_name:
        skip_words = {"cv", "resume", "curriculum vitae", "profile", "rules", "policy", "attendance", "ppe", "safety"}
        for ln in lines[:10]:
            cleaned = re.sub(r"\s+", " ", ln).strip()
            if (
                2 <= len(cleaned.split()) <= 5
                and len(cleaned) <= 48
                and cleaned.lower() not in skip_words
                and not any(ch in cleaned for ch in ("@", ":", "/", "|"))
                and not any(ch.isdigit() for ch in cleaned)
            ):
                full_name = cleaned
                break

    rules: list[str] = []
    seen_rules: set[str] = set()
    contact_prefix_re = re.compile(r"^(?:phone|mobile|tel|telephone|cell|email|e-mail|contact|fax|address)\s*[:\-]", re.I)
    for ln in lines:
        low = ln.lower()
        if len(ln) < 6 or len(ln) > 220 or contact_prefix_re.match(ln):
            continue
        if any(k in low for k in _RULE_KEYWORDS):
            norm = re.sub(r"\s+", " ", ln).strip()
            if norm.lower() not in seen_rules:
                seen_rules.add(norm.lower())
                rules.append(norm)
        if len(rules) >= 20:
            break

    role = _infer_role(full_text)
    return (
        {
            "full_name": full_name,
            "member_id": member_id,
            "email": email,
            "phone": phone,
            "role": role,
            "department": department,
        },
        rules,
    )


def _extract_raw_xobject_images(page: Any, cv2_mod: Any, np_mod: Any) -> list[tuple[str, Any]]:
    """Extract embedded PDF /Image XObjects directly via pypdf + OpenCV (bypasses buggy Image.open wrappers)."""
    found: list[tuple[str, Any]] = []
    try:
        resources = page.get("/Resources")
        if resources is None:
            return found
        res_obj = resources.get_object() if hasattr(resources, "get_object") else resources
        xobjs = res_obj.get("/XObject") if hasattr(res_obj, "get") else None
        if xobjs is None:
            return found
        xobjs = xobjs.get_object() if hasattr(xobjs, "get_object") else xobjs
    except Exception:
        return found

    for name, ref in xobjs.items():
        try:
            obj = ref.get_object() if hasattr(ref, "get_object") else ref
            if not hasattr(obj, "get") or str(obj.get("/Subtype")) != "/Image":
                continue
            filt = obj.get("/Filter")
            filt_list = [str(f) for f in filt] if isinstance(filt, list) else ([str(filt)] if filt else [])

            frame = None
            # Direct compressed JPEG / JPEG2000 stream — fastest & lossless
            if any(f in ("/DCTDecode", "/JPXDecode") for f in filt_list):
                raw_bytes = getattr(obj, "_data", None)
                if raw_bytes is None:
                    raw_bytes = obj.get_data()
                if raw_bytes:
                    arr = np_mod.frombuffer(raw_bytes, dtype=np_mod.uint8)
                    frame = cv2_mod.imdecode(arr, cv2_mod.IMREAD_COLOR)
            else:
                # Decoded raw pixel buffer (/FlateDecode or uncompressed)
                w = int(obj.get("/Width") or 0)
                h = int(obj.get("/Height") or 0)
                bpc = int(obj.get("/BitsPerComponent") or 8)
                cs = str(obj.get("/ColorSpace") or "")
                if w > 0 and h > 0 and bpc == 8:
                    raw_bytes = obj.get_data()
                    arr = np_mod.frombuffer(raw_bytes, dtype=np_mod.uint8)
                    if "RGB" in cs and arr.size >= w * h * 3:
                        rgb = arr[: w * h * 3].reshape((h, w, 3))
                        frame = cv2_mod.cvtColor(rgb, cv2_mod.COLOR_RGB2BGR)
                    elif "Gray" in cs and arr.size >= w * h:
                        gray = arr[: w * h].reshape((h, w))
                        frame = cv2_mod.cvtColor(gray, cv2_mod.COLOR_GRAY2BGR)
            if frame is not None:
                found.append((str(name).lstrip("/"), frame))
        except Exception:
            continue
    return found


def extract_pdf_cv(data: bytes, filename: str, gallery: Any) -> dict[str, Any]:
    """Extract structured text fields, rule lines, and embedded portraits from a PDF/CV."""
    if not data:
        return {"ok": False, "error": "Empty file received."}
    if not data.lstrip()[:8].startswith(b"%PDF"):
        return {"ok": False, "error": f"File '{filename}' is not a valid PDF document (missing %PDF header)."}

    try:
        from pypdf import PdfReader  # type: ignore
    except Exception as exc:
        return {"ok": False, "error": f"pypdf is not installed: {exc}"}

    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore
    except Exception as exc:
        return {"ok": False, "error": f"OpenCV/NumPy unavailable: {exc}"}

    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception as exc:
        return {"ok": False, "error": f"Could not parse PDF '{filename}': {exc}"}

    if getattr(reader, "is_encrypted", False):
        try:
            reader.decrypt("")
        except Exception:
            return {"ok": False, "error": f"PDF '{filename}' is password-protected and cannot be read."}

    page_texts: list[str] = []
    portraits: list[dict[str, Any]] = []
    max_portraits = 6

    for p_idx, page in enumerate(reader.pages):
        try:
            txt = page.extract_text() or ""
        except Exception:
            txt = ""
        if txt.strip():
            page_texts.append(txt)

        if len(portraits) >= max_portraits:
            continue

        extracted_imgs = _extract_raw_xobject_images(page, cv2, np)
        if not extracted_imgs:
            try:
                for img_file in page.images:
                    if len(extracted_imgs) >= max_portraits:
                        break
                    try:
                        raw_img = getattr(img_file, "data", None)
                        if not raw_img:
                            continue
                        arr = np.frombuffer(raw_img, dtype=np.uint8)
                        frm = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                        if frm is not None:
                            extracted_imgs.append((str(getattr(img_file, "name", f"image_{len(extracted_imgs)+1}.jpg")), frm))
                    except Exception:
                        continue
            except Exception:
                pass

        for img_name, frame in extracted_imgs:
            if len(portraits) >= max_portraits:
                break

            h, w = frame.shape[:2]
            if w < 48 or h < 48:
                continue

            quality = gallery.check_photo_quality(frame)
            rec = gallery.recognize_frame(frame, multiscale=False, include_crops=False)
            faces = rec.get("faces", []) if rec.get("ok") else []

            # Encode thumbnail (cap at 640px max side for fast UI transfer & enrollment quality)
            enc_frame = frame
            max_side = max(w, h)
            if max_side > 640:
                sc = 640.0 / max_side
                enc_frame = cv2.resize(frame, (int(w * sc), int(h * sc)))
            ok_enc, buf = cv2.imencode(".jpg", enc_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
            if not ok_enc:
                continue
            b64_uri = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")

            portraits.append(
                {
                    "index": len(portraits),
                    "page": p_idx + 1,
                    "name": img_name,
                    "width": w,
                    "height": h,
                    "quality": quality,
                    "faces": faces,
                    "image_base64": b64_uri,
                }
            )

    full_text = "\n".join(page_texts)
    fields, rules = _parse_fields_and_rules(full_text)

    # If the PDF embedded a face that already matches an enrolled person and name wasn't parsed, surface it
    best_match_info = None
    for pr in portraits:
        for fc in pr.get("faces", []):
            if fc.get("status") == "Identified":
                best_match_info = {
                    "entity_id": fc.get("entity_id"),
                    "name": fc.get("name"),
                    "match_pct": fc.get("match_pct"),
                }
                break
        if best_match_info:
            break

    return {
        "ok": True,
        "filename": filename,
        "pages": len(reader.pages),
        "text_preview": full_text[:3000],
        "fields": fields,
        "rules": rules,
        "portraits": portraits,
        "portrait_count": len(portraits),
        "existing_match": best_match_info,
    }
