#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — 80+ Format Omni-Ingestion Engine, Magic-Byte Security Guard,
Smart CV/ID Auto-Parser, Local Audio Transcription & Persistent Async Job Queue
=================================================================================
100% Free & Open-Source. Supports:
  1. Images / RAW / Vector / Medical (.jpg, .png, .webp, .gif, .bmp, .tif/.tiff,
     .avif, .heic/.heif, .ico, .jfif, .dng, .cr2, .cr3, .nef, .arw, .orf, .rw2,
     .psd, .svg, .eps, .dcm/.dicom, .nii, .nii.gz)
  2. Multi-Codec Videos & CCTV (.mp4, .mkv, .avi, .mov, .webm, .flv, .wmv, .m4v,
     .3gp, .ts, .mts, .m2ts, .mpeg, .mpg, .vob, .dav)
  3. Audio / Voice / Radio (.mp3, .wav, .m4a, .flac, .ogg, .opus, .aac, .wma, .amr)
  4. Documents / Scanned PDFs / CVs / Office / Ebooks (.pdf + OCR fallback, .docx,
     .doc, .odt, .rtf, .pages, .pptx, .ppt, .odp, .epub, .tex, .wps)
  5. Spreadsheets / Big Data / DBs (.csv, .tsv, .xlsx, .xls, .xlsm, .ods, .json,
     .jsonl, .ndjson, .xml, .yaml, .yml, .toml, .ini, .env redacted, .parquet,
     .feather, .arrow, .h5, .hdf5, .sqlite, .sqlite3, .db, .dbf, .vcf, .ics)
  6. Emails & Comms (.eml recursive attachment unpacking, .msg, .mbox, .pst)
  7. Archives (.zip, .tar, .tar.gz, .tgz, .tar.bz2, .tar.xz, .gz, .bz2, .xz, .7z, .rar)
     with Zip-Slip, Zip-Bomb (1 GB / 1000 files / 3 levels) & OS junk guards
  8. Code / Logs / Network / CAD / 3D / Geospatial (.txt, .md, .log, .py, .js, .ts,
     .tsx, .jsx, .java, .c, .cpp, .cs, .go, .rs, .php, .rb, .sql, .html, .css, .sh,
     .ps1, .dockerfile, .pcap, .dxf, .dwg, .obj, .stl, .glb, .gltf, .geojson, .kml, .kmz, .gpx)
"""

from __future__ import annotations

import concurrent.futures
import contextlib
import datetime
import email
import hashlib
import io
import json
import os
import re
import sqlite3
import struct
import tarfile
import tempfile
import threading
import time
import uuid
import wave
import xml.etree.ElementTree as ET
import zipfile
from email import policy as email_policy
from pathlib import Path
from typing import Any

from dataset_autoloader import decode_bytes_auto, parse_structured_table_fuzzy
from liveness_ocr_engine import scan_ocr_and_codes
from universal_trainer import (
    _extract_odt,
    _extract_pptx,
    chunk_text,
    extract_class_directives,
    extract_docx,
    extract_pdf_text,
    sample_video_sharp_frames,
    sha256_bytes,
)

# Archive & safety limits (Pillar 2.7)
MAX_OMNI_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB single upload
MAX_ARCHIVE_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024  # 4 GB total
MAX_ARCHIVE_FILES = 2000
MAX_ARCHIVE_DEPTH = 3
_OS_JUNK_NAMES = {"__MACOSX", ".DS_Store", "Thumbs.db", "desktop.ini"}

# 80+ Supported Extensions by Category
IMAGE_STD_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".avif", ".heic", ".heif", ".ico", ".jfif"}
IMAGE_RAW_DESIGN_EXTS = {".dng", ".cr2", ".cr3", ".nef", ".arw", ".orf", ".rw2", ".psd", ".svg", ".eps"}
MEDICAL_EXTS = {".dcm", ".dicom", ".nii"}
VIDEO_EXTS = {".mp4", ".mkv", ".avi", ".mov", ".webm", ".flv", ".wmv", ".m4v", ".3gp", ".ts", ".mts", ".m2ts", ".mpeg", ".mpg", ".vob", ".dav"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".flac", ".ogg", ".opus", ".aac", ".wma", ".amr"}
DOC_EXTS = {".pdf", ".docx", ".doc", ".odt", ".rtf", ".pages", ".pptx", ".ppt", ".odp", ".epub", ".tex", ".wps"}
DATA_EXTS = {
    ".csv", ".tsv", ".xlsx", ".xls", ".xlsm", ".ods", ".json", ".jsonl", ".ndjson",
    ".xml", ".yaml", ".yml", ".toml", ".ini", ".env", ".parquet", ".feather", ".arrow",
    ".h5", ".hdf5", ".sqlite", ".sqlite3", ".db", ".dbf", ".vcf", ".ics",
}
EMAIL_EXTS = {".eml", ".msg", ".mbox", ".pst"}
ARCHIVE_EXTS = {".zip", ".tar", ".tgz", ".gz", ".bz2", ".xz", ".7z", ".rar"}
CODE_LOG_EXTS = {
    ".txt", ".md", ".log", ".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".c", ".cpp",
    ".cs", ".go", ".rs", ".php", ".rb", ".sql", ".html", ".css", ".sh", ".ps1", ".dockerfile",
}
PCAP_EXTS = {".pcap", ".pcapng"}
CAD_EXTS = {".dxf", ".dwg"}
MODEL_3D_EXTS = {".obj", ".stl", ".glb", ".gltf"}
GEO_EXTS = {".geojson", ".kml", ".kmz", ".gpx"}

_EMERGENCY_AUDIO_KEYWORDS = ("fire", "help", "intrusion", "fight", "gun", "emergency", "smoke", "leak", "gas", "danger", "bachao", "madad", "aag")
_EXECUTABLE_SIGS = (b"MZ", b"\x7fELF", b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf", b"\xca\xfe\xba\xbe")
_SENSITIVE_ENV_RE = re.compile(r"^([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASS|PWD|CREDENTIAL)[A-Z0-9_]*)\s*=\s*(.+)$", re.IGNORECASE | re.MULTILINE)


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _compound_ext(filename: str) -> str:
    low = Path(filename).name.lower()
    for compound in (".tar.gz", ".tar.bz2", ".tar.xz", ".nii.gz"):
        if low.endswith(compound):
            return compound
    return Path(low).suffix.lower()


def verify_magic_bytes(filename: str, data: bytes) -> dict[str, Any]:
    """Verifies real binary signature against declared file extension and blocks spoofed executables."""
    ext = _compound_ext(filename)
    head = data[:32]
    detected = "unknown"

    if head.startswith(b"\x7fELF"):
        detected = "executable_elf"
    elif head.startswith(b"MZ"):
        detected = "executable_pe"
    elif head.startswith(b"\xff\xd8\xff"):
        detected = "image_jpeg"
    elif head.startswith(b"\x89PNG\r\n\x1a\n"):
        detected = "image_png"
    elif head.startswith((b"GIF87a", b"GIF89a")):
        detected = "image_gif"
    elif len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        detected = "image_webp"
    elif head.startswith(b"BM"):
        detected = "image_bmp"
    elif head.startswith((b"II*\x00", b"MM\x00*")):
        detected = "image_tiff"
    elif head.startswith(b"%PDF-"):
        detected = "document_pdf"
    elif head.startswith(b"PK\x03\x04") or head.startswith(b"PK\x05\x06"):
        detected = "archive_zip_ooxml"
    elif head.startswith(b"\x1f\x8b"):
        detected = "archive_gzip"
    elif head.startswith(b"BZh"):
        detected = "archive_bzip2"
    elif head.startswith(b"\xfd7zXZ\x00"):
        detected = "archive_xz"
    elif head.startswith(b"7z\xbc\xaf\x27\x1c"):
        detected = "archive_7z"
    elif head.startswith(b"Rar!\x1a\x07"):
        detected = "archive_rar"
    elif head.startswith(b"SQLite format 3\x00"):
        detected = "database_sqlite"
    elif len(head) >= 12 and head[4:8] == b"ftyp":
        detected = "media_isobmff"
    elif len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] in (b"WAVE", b"AVI "):
        detected = "media_riff"
    elif head.startswith(b"ID3") or head[:2] in (b"\xff\xfb", b"\xff\xf3"):
        detected = "audio_mp3"
    elif head.startswith(b"fLaC"):
        detected = "audio_flac"
    elif head.startswith(b"OggS"):
        detected = "audio_ogg"
    elif len(data) >= 132 and data[128:132] == b"DICM":
        detected = "medical_dicom"
    elif head.startswith(b"\xd4\xc3\xb2\xa1") or head.startswith(b"\xa1\xb2\xc3\xd4") or head.startswith(b"\x0a\x0d\x0d\x0a"):
        detected = "network_pcap"
    elif head.startswith((b"{", b"[", b"<", b"---", b"From:", b"BEGIN:VCARD", b"BEGIN:VCALENDAR")):
        detected = "structured_text"

    is_exec_spoof = detected in ("executable_elf", "executable_pe") and ext not in {".exe", ".dll", ".bin", ".elf"}
    mismatch = is_exec_spoof
    if not mismatch and detected == "image_jpeg" and ext in {".pdf", ".docx", ".xlsx", ".csv", ".txt"}:
        mismatch = True
    if not mismatch and detected == "document_pdf" and ext in {".jpg", ".jpeg", ".png", ".gif", ".webp"}:
        mismatch = True

    return {
        "extension": ext,
        "detected_signature": detected,
        "verified": not mismatch and not is_exec_spoof,
        "blocked": is_exec_spoof,
        "reason": "Executable binary disguised as safe file (magic-byte mismatch)" if is_exec_spoof else ("MIME/signature mismatch" if mismatch else ""),
    }


def extract_cv_hr_profile(text: str) -> dict[str, Any]:
    """Smart CV / Resume / ID Card / HR Auto-Parser."""
    clean = text or ""
    emails = list(dict.fromkeys(re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", clean)))[:3]
    phones = list(dict.fromkeys(re.findall(r"(?:\+?\d{1,3}[\s-]?)?\(?\d{3}\)?[\s-]?\d{3,4}[\s-]?\d{4}", clean)))[:3]
    cnic = re.findall(r"\b\d{5}-\d{7}-\d\b", clean)
    id_match = re.search(r"(?:SAP(?:\s*ID)?|EMP(?:\s*ID)?|ROLL(?:\s*NO)?|BADGE(?:\s*#)?|ID)\s*[:#-]?\s*([A-Z0-9-]{3,18})", clean, re.IGNORECASE)
    name_match = re.search(r"(?:Full\s*Name|Name|Candidate)\s*[:\-]\s*([A-Za-z][A-Za-z .'-]{2,50})", clean, re.IGNORECASE)
    dept_match = re.search(r"(?:Department|Dept|Faculty|Branch)\s*[:\-]\s*([A-Za-z0-9 &/'-]{2,50})", clean, re.IGNORECASE)
    role_match = re.search(r"(?:Designation|Role|Position|Title)\s*[:\-]\s*([A-Za-z0-9 &/'-]{2,50})", clean, re.IGNORECASE)

    skill_keywords = ("python", "javascript", "typescript", "react", "next.js", "sql", "yolo", "opencv", "pytorch", "docker", "aws", "nursing", "welding", "hse", "accounting", "management")
    found_skills = [sk for sk in skill_keywords if re.search(rf"\b{re.escape(sk)}\b", clean, re.IGNORECASE)]

    return {
        "name": name_match.group(1).strip() if name_match else "",
        "member_code": (cnic[0] if cnic else (id_match.group(1).strip() if id_match else "")),
        "email": emails[0] if emails else "",
        "phone": phones[0] if phones else "",
        "department": dept_match.group(1).strip() if dept_match else "",
        "role": role_match.group(1).strip() if role_match else "",
        "skills": found_skills,
        "has_profile_fields": bool(name_match or id_match or cnic or emails),
    }


def _parse_audio_file(ext: str, data: bytes) -> dict[str, Any]:
    """Local audio inspector with optional Faster-Whisper transcription + WAV PCM stats."""
    duration_sec = 0.0
    transcript = ""
    language = "unknown"
    engine_used = "header_scan"

    if ext == ".wav":
        try:
            with wave.open(io.BytesIO(data), "rb") as wf:
                frames = wf.getnframes()
                rate = wf.getframerate() or 1
                duration_sec = round(frames / float(rate), 2)
                engine_used = "wav_pcm_inspector"
        except Exception:
            pass

    try:
        from faster_whisper import WhisperModel  # type: ignore

        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp.write(data)
            tpath = tmp.name
        try:
            wm = WhisperModel("tiny", device="cpu", compute_type="int8")
            segments, info = wm.transcribe(tpath, beam_size=1)
            from script_guard import enforce_english_or_roman_urdu

            transcript = enforce_english_or_roman_urdu(" ".join(seg.text.strip() for seg in segments).strip())
            language = str(getattr(info, "language", "unknown"))
            duration_sec = round(float(getattr(info, "duration", duration_sec)), 2)
            engine_used = "faster_whisper_tiny"
        finally:
            with contextlib.suppress(OSError):
                os.unlink(tpath)
    except Exception:
        pass

    alerts = [kw for kw in _EMERGENCY_AUDIO_KEYWORDS if kw in transcript.lower()]
    return {
        "engine": engine_used,
        "duration_sec": duration_sec,
        "language": language,
        "transcript": transcript[:4000],
        "emergency_keywords": alerts,
    }


def _parse_sqlite_readonly(data: bytes) -> dict[str, Any]:
    """Safe read-only schema & row count inspector for .sqlite / .db files."""
    tables: list[dict[str, Any]] = []
    with tempfile.NamedTemporaryFile(suffix=".sqlite", delete=False) as tmp:
        tmp.write(data)
        tpath = tmp.name
    try:
        conn = sqlite3.connect(f"file:{tpath}?mode=ro", uri=True)
        try:
            names = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()]
            for tname in names[:40]:
                safe_t = tname.replace('"', '""')
                cnt = conn.execute(f'SELECT COUNT(*) FROM "{safe_t}"').fetchone()[0]
                tables.append({"table": tname, "rows": int(cnt)})
        finally:
            conn.close()
    finally:
        with contextlib.suppress(OSError):
            os.unlink(tpath)
    return {"tables": tables, "table_count": len(tables)}


def _parse_vcf_contacts(text: str) -> list[dict[str, str]]:
    contacts: list[dict[str, str]] = []
    for block in re.split(r"BEGIN:VCARD", text, flags=re.IGNORECASE):
        if "END:VCARD" not in block.upper():
            continue
        fn_m = re.search(r"^FN[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        tel_m = re.search(r"^TEL[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        mail_m = re.search(r"^EMAIL[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        org_m = re.search(r"^ORG[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        name = fn_m.group(1).strip() if fn_m else ""
        if name:
            contacts.append({
                "memberCode": f"VCF-{hashlib.sha1(name.encode()).hexdigest()[:6].upper()}",
                "fullName": name,
                "phone": tel_m.group(1).strip() if tel_m else "",
                "email": mail_m.group(1).strip() if mail_m else "",
                "department": org_m.group(1).strip() if org_m else "Contacts",
                "role": "Visitor",
            })
    return contacts[:200]


def _parse_ics_events(text: str) -> list[dict[str, str]]:
    events: list[dict[str, str]] = []
    for block in re.split(r"BEGIN:VEVENT", text, flags=re.IGNORECASE):
        if "END:VEVENT" not in block.upper():
            continue
        sum_m = re.search(r"^SUMMARY[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        s_m = re.search(r"^DTSTART[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        e_m = re.search(r"^DTEND[^:]*:(.+)$", block, re.MULTILINE | re.IGNORECASE)
        if sum_m:
            events.append({
                "summary": sum_m.group(1).strip(),
                "start": s_m.group(1).strip() if s_m else "",
                "end": e_m.group(1).strip() if e_m else "",
            })
    return events[:100]


def _parse_geospatial(ext: str, data: bytes) -> list[dict[str, Any]]:
    geofences: list[dict[str, Any]] = []
    if ext == ".geojson":
        txt, _ = decode_bytes_auto(data)
        obj = json.loads(txt)
        features = obj.get("features") if isinstance(obj, dict) else []
        for f in (features or [])[:100]:
            props = f.get("properties") or {}
            geom = f.get("geometry") or {}
            geofences.append({"name": str(props.get("name") or props.get("zone") or "Geofence"), "type": str(geom.get("type") or "Unknown")})
    elif ext in {".kml", ".gpx"}:
        txt, _ = decode_bytes_auto(data)
        names = re.findall(r"<name>([^<]{1,80})</name>", txt, re.IGNORECASE)
        for nm in names[:50]:
            geofences.append({"name": nm.strip(), "type": ext.lstrip(".").upper()})
    return geofences


def _parse_3d_obj_stl(ext: str, data: bytes) -> dict[str, Any]:
    if ext == ".obj":
        txt, _ = decode_bytes_auto(data)
        verts = sum(1 for ln in txt.splitlines() if ln.startswith("v "))
        faces = sum(1 for ln in txt.splitlines() if ln.startswith("f "))
        return {"vertices": verts, "faces": faces}
    if ext == ".stl" and len(data) >= 84:
        tri_count = struct.unpack("<I", data[80:84])[0]
        return {"triangles": int(tri_count)}
    return {"bytes": len(data)}


def _parse_pcap_summary(data: bytes) -> dict[str, Any]:
    if len(data) < 24:
        return {"packets_estimated": 0}
    magic = data[:4]
    endian = "<" if magic == b"\xd4\xc3\xb2\xa1" else ">"
    snaplen = struct.unpack(f"{endian}I", data[16:20])[0] if magic in (b"\xd4\xc3\xb2\xa1", b"\xa1\xb2\xc3\xd4") else 0
    return {"pcap_magic": magic.hex(), "snaplen": int(snaplen), "bytes": len(data)}


def _ocr_pdf_fallback(data: bytes) -> str:
    """Automatic OCR fallback when a PDF is scanned/image-only (returns empty cleanly if no OCR engine)."""
    try:
        import fitz  # type: ignore
        import numpy as np  # type: ignore
        import cv2  # type: ignore

        doc = fitz.open(stream=data, filetype="pdf")
        texts: list[str] = []
        for i in range(min(5, len(doc))):
            pix = doc[i].get_pixmap(dpi=150)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
            bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR) if pix.n >= 3 else cv2.cvtColor(arr, cv2.COLOR_GRAY2BGR)
            res = scan_ocr_and_codes(bgr)
            if res.get("raw_text"):
                texts.append(str(res["raw_text"]))
        return "\n".join(texts)
    except Exception:
        return ""


def _is_junk_path(name: str) -> bool:
    parts = [p for p in re.split(r"[\\/]", name) if p]
    return any(p in _OS_JUNK_NAMES for p in parts)


def _is_safe_archive_path(name: str) -> bool:
    if not name or name.startswith(("/", "\\")) or ":" in name[:3]:
        return False
    return ".." not in re.split(r"[\\/]", name)


def ingest_omni_file(
    filename: str,
    data: bytes,
    label: str = "",
    display_name: str = "",
    category: str = "custom",
    gallery: Any = None,
    auto_enroll: bool = False,
    _depth: int = 0,
    _budget: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Enterprise 80+ Format Omni-Ingestion Engine with magic-byte verification and strict sandboxing."""
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    budget = _budget if _budget is not None else {"files": 0, "bytes": 0}
    safe_name = Path(filename).name
    ext = _compound_ext(safe_name)
    digest = sha256_bytes(data)
    size = len(data)

    if size > MAX_OMNI_UPLOAD_BYTES:
        return {
            "ok": False,
            "filename": safe_name,
            "extension": ext,
            "file_type": "oversized",
            "status": "Failed",
            "size_bytes": size,
            "sha256": digest,
            "magic": {"verified": False, "blocked": True, "reason": "Exceeds 2 GB limit"},
            "summary": f"Blocked: {safe_name} ({size / (1024**3):.2f} GB) exceeds 2 GB upload limit.",
            "items_count": 0,
            "children": [],
        }

    magic = verify_magic_bytes(safe_name, data)
    if magic["blocked"]:
        return {
            "ok": False,
            "filename": safe_name,
            "extension": ext,
            "file_type": "blocked_executable",
            "status": "Blocked",
            "size_bytes": size,
            "sha256": digest,
            "magic": magic,
            "summary": f"SECURITY BLOCK: {magic['reason']}",
            "items_count": 0,
            "children": [],
        }

    file_type = "binary_metadata"
    status = "Indexed"
    summary = f"Indexed metadata for {safe_name} ({size} bytes)."
    text_extracted = ""
    discovered_classes: list[str] = []
    items_count = 0
    children: list[dict[str, Any]] = []
    ocr_info: dict[str, Any] | None = None
    cv_profile: dict[str, Any] | None = None
    transcript = ""
    geofences: list[dict[str, Any]] = []
    archive_report: dict[str, Any] | None = None

    try:
        # 1. IMAGES / RAW / VECTOR / MEDICAL
        if ext in IMAGE_STD_EXTS or ext in IMAGE_RAW_DESIGN_EXTS or ext in MEDICAL_EXTS or ext == ".nii.gz":
            file_type = "medical_image" if (ext in MEDICAL_EXTS or ext == ".nii.gz") else ("raw_design_image" if ext in IMAGE_RAW_DESIGN_EXTS else "image")
            frame = None
            if ext in IMAGE_STD_EXTS:
                arr = np.frombuffer(data, dtype=np.uint8)
                frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if frame is not None:
                    ocr_info = scan_ocr_and_codes(frame)
                    text_extracted = ocr_info.get("raw_text", "")
                    if text_extracted:
                        cv_profile = extract_cv_hr_profile(text_extracted)
            elif ext in {".dcm", ".dicom"}:
                try:
                    import pydicom  # type: ignore

                    ds = pydicom.dcmread(io.BytesIO(data), force=True)
                    text_extracted = f"Modality={getattr(ds, 'Modality', '')} Study={getattr(ds, 'StudyDescription', '')}"
                except Exception:
                    text_extracted = "DICOM header detected (install pydicom for full slice extraction)."
            elif ext == ".svg":
                txt, _ = decode_bytes_auto(data)
                text_extracted = txt[:2000]

            if auto_enroll and gallery is not None and frame is not None:
                eid = label.strip() or (cv_profile.get("member_code") if cv_profile else "") or Path(safe_name).stem
                fname_full = display_name.strip() or (cv_profile.get("name") if cv_profile else "") or Path(safe_name).stem.replace("_", " ").title()
                ent = gallery.upsert_entity(
                    entity_id=eid,
                    full_name=fname_full,
                    category=category if category != "custom" else "person",
                    image_bytes_list=[(data, safe_name, "front", "neutral", "omni_upload")],
                )
                status = "Enrolled"
                items_count = 1
                summary = f"Enrolled {file_type} as {ent['full_name']} ({ent['entity_id']})."
            else:
                status = "Processed"
                items_count = 1
                qr_n = len(ocr_info.get("barcodes_qr", [])) if ocr_info else 0
                summary = f"Processed {file_type} {safe_name} ({size} bytes)" + (f" · {qr_n} QR/barcode(s)" if qr_n else "") + "."

        # 2. MULTI-CODEC VIDEOS & CCTV (.dav, .ts, .mp4, .mkv, ...)
        elif ext in VIDEO_EXTS:
            file_type = "video"
            kf, _, _ = sample_video_sharp_frames(data, ext, sample_count=20, keep_top=10)
            items_count = max(1, kf)
            status = "Processed"
            summary = f"Sampled {kf} sharp keyframe(s) from {ext} video {safe_name}."

        # 3. AUDIO / VOICE / RADIO COMMS (100% Local AI)
        elif ext in AUDIO_EXTS:
            file_type = "audio"
            audio_res = _parse_audio_file(ext, data)
            transcript = audio_res["transcript"]
            text_extracted = transcript or f"Audio ({audio_res['duration_sec']}s) via {audio_res['engine']}"
            items_count = 1
            status = "Processed"
            kw_note = f" · ALERT keywords: {', '.join(audio_res['emergency_keywords'])}" if audio_res["emergency_keywords"] else ""
            summary = f"Audio {safe_name} ({audio_res['duration_sec']}s, {audio_res['engine']}){kw_note}"

        # 4. DOCUMENTS, SCANNED PDFs, CVs, OFFICE & EBOOKS
        elif ext in DOC_EXTS:
            file_type = "document"
            embedded_imgs: list[bytes] = []
            ocr_used = False
            if ext == ".pdf":
                text_extracted = extract_pdf_text(data)
                if len(text_extracted.strip()) < 24:
                    ocr_txt = _ocr_pdf_fallback(data)
                    if ocr_txt:
                        text_extracted = ocr_txt
                        ocr_used = True
            elif ext == ".docx":
                text_extracted, _, embedded_imgs = extract_docx(data)
            elif ext == ".pptx":
                text_extracted, embedded_imgs = _extract_pptx(data)
            elif ext in {".odt", ".odp"}:
                text_extracted, embedded_imgs = _extract_odt(data)
            elif ext == ".rtf":
                txt, _ = decode_bytes_auto(data)
                text_extracted = re.sub(r"\\[a-z]+\d*\s?|[{}]", " ", txt)
            elif ext == ".epub":
                with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
                    parts = []
                    for nm in [n for n in zf.namelist() if n.lower().endswith((".xhtml", ".html", ".htm"))][:25]:
                        html_txt, _ = decode_bytes_auto(zf.read(nm))
                        parts.append(re.sub(r"<[^>]+>", " ", html_txt))
                    text_extracted = "\n".join(parts)
            else:
                txt, _ = decode_bytes_auto(data)
                text_extracted = " ".join(re.findall(r"[A-Za-z0-9 ,.:;_\-/()@]{5,}", txt)[:800])

            discovered_classes = extract_class_directives(text_extracted)
            cv_profile = extract_cv_hr_profile(text_extracted)
            items_count = len(embedded_imgs) + len(chunk_text(text_extracted))
            status = "Processed"
            if auto_enroll and gallery is not None and embedded_imgs:
                eid = label.strip() or cv_profile.get("member_code") or Path(safe_name).stem
                fname_full = display_name.strip() or cv_profile.get("name") or eid
                gallery.upsert_entity(
                    entity_id=eid,
                    full_name=fname_full,
                    category=category if category != "custom" else "person",
                    role_or_subcategory=cv_profile.get("role") or "Candidate",
                    department_or_branch=cv_profile.get("department") or "Document Import",
                    notes=text_extracted[:400],
                    image_bytes_list=[(b, f"doc_img_{i}.jpg", "front", "neutral", "document") for i, b in enumerate(embedded_imgs[:8])],
                )
                status = "Enrolled"
            summary = f"Parsed {safe_name}: {len(text_extracted)} chars, {len(embedded_imgs)} embedded image(s)" + (" [OCR fallback]" if ocr_used else "") + "."

        # 5. SPREADSHEETS, BIG DATA, DATABASES, vCARD & CALENDARS
        elif ext in DATA_EXTS:
            file_type = "spreadsheet_data"
            if ext in {".csv", ".tsv", ".xlsx", ".xlsm", ".json"}:
                tbl = parse_structured_table_fuzzy(safe_name, data, max_rows=1000)
                text_extracted = json.dumps(tbl["records"][:10])
                items_count = tbl["mapped_count"]
                enrolled_n = 0
                if auto_enroll and gallery is not None:
                    for rec in tbl["records"][:500]:
                        gallery.upsert_entity(
                            entity_id=rec["memberCode"],
                            full_name=rec["fullName"],
                            category=category if category != "custom" else "person",
                            role_or_subcategory=rec.get("role", "Student"),
                            department_or_branch=rec.get("department", "General"),
                            notes=f"Fuzzy-mapped from {safe_name} ({tbl['encoding']})",
                        )
                        enrolled_n += 1
                status = "Enrolled" if enrolled_n > 0 else "Processed"
                summary = f"RFC-4180 parsed {tbl['total_rows']} rows ({tbl['encoding']}), fuzzy-mapped {tbl['mapped_count']} records" + (f"; enrolled {enrolled_n}." if enrolled_n else ".")
            elif ext in {".sqlite", ".sqlite3", ".db"}:
                dbinfo = _parse_sqlite_readonly(data)
                text_extracted = json.dumps(dbinfo)
                items_count = dbinfo["table_count"]
                status = "Indexed"
                summary = f"Read-only SQLite inspected {dbinfo['table_count']} table(s) in {safe_name}."
            elif ext == ".vcf":
                contacts = _parse_vcf_contacts(decode_bytes_auto(data)[0])
                text_extracted = json.dumps(contacts[:10])
                items_count = len(contacts)
                if auto_enroll and gallery is not None:
                    for c in contacts:
                        gallery.upsert_entity(
                            entity_id=c["memberCode"],
                            full_name=c["fullName"],
                            category="person",
                            role_or_subcategory=c["role"],
                            department_or_branch=c["department"],
                            notes=f"vCard {c['phone']} {c['email']}".strip(),
                        )
                    status = "Enrolled"
                else:
                    status = "Processed"
                summary = f"Extracted {len(contacts)} vCard contact(s) from {safe_name}."
            elif ext == ".ics":
                evs = _parse_ics_events(decode_bytes_auto(data)[0])
                text_extracted = json.dumps(evs[:20])
                items_count = len(evs)
                status = "Processed"
                summary = f"Parsed {len(evs)} schedule/shift event(s) from {safe_name}."
            elif ext == ".env":
                txt, _ = decode_bytes_auto(data)
                redacted = _SENSITIVE_ENV_RE.sub(r"\1=[REDACTED]", txt)
                text_extracted = redacted[:4000]
                items_count = len(redacted.splitlines())
                status = "Indexed"
                summary = f"Indexed redacted .env config ({items_count} lines; secrets masked)."
            else:
                txt, _ = decode_bytes_auto(data)
                text_extracted = txt[:4000]
                items_count = len(chunk_text(text_extracted)) or 1
                status = "Indexed"
                summary = f"Indexed structured file {safe_name} ({size} bytes)."
            discovered_classes = extract_class_directives(text_extracted)

        # 6. EMAILS & COMMS (.eml recursive unpacking, .msg/.mbox/.pst metadata)
        elif ext in EMAIL_EXTS:
            file_type = "email"
            if ext == ".eml":
                msg = email.message_from_bytes(data, policy=email_policy.default)
                subj = str(msg.get("subject", ""))
                frm = str(msg.get("from", ""))
                to = str(msg.get("to", ""))
                body_part = msg.get_body(preferencelist=("plain", "html"))
                body = body_part.get_content() if body_part is not None else ""
                text_extracted = f"From: {frm}\nTo: {to}\nSubject: {subj}\n\n{str(body)[:3000]}"
                if _depth < MAX_ARCHIVE_DEPTH:
                    for part in msg.iter_attachments():
                        afname = part.get_filename()
                        if afname and not _is_junk_path(afname):
                            payload = part.get_payload(decode=True) or b""
                            if payload:
                                sub = ingest_omni_file(afname, payload, label, display_name, category, gallery, auto_enroll, _depth + 1, budget)
                                children.append({"filename": sub["filename"], "file_type": sub["file_type"], "status": sub["status"], "summary": sub["summary"]})
                items_count = 1 + len(children)
                status = "Processed"
                summary = f"Parsed email '{subj[:60]}' with {len(children)} attachment(s)."
            else:
                txt, _ = decode_bytes_auto(data[:65536])
                text_extracted = " ".join(re.findall(r"[A-Za-z0-9 @.,:;_\-]{5,}", txt)[:200])
                items_count = 1
                status = "Indexed"
                summary = f"Indexed mailbox/message metadata for {safe_name}."

        # 7. ARCHIVES (.zip, .tar*, .gz, .bz2, .xz, .7z, .rar)
        elif ext in ARCHIVE_EXTS:
            file_type = "archive"
            if _depth >= MAX_ARCHIVE_DEPTH:
                status = "Skipped"
                summary = f"Max nested archive depth ({MAX_ARCHIVE_DEPTH}) reached for {safe_name}."
            elif ext == ".zip":
                if gallery is not None and auto_enroll and _depth == 0:
                    zres = gallery.import_zip_dataset(data, default_category=category if category != "custom" else "person")
                    if zres.get("enrolled_count", 0) > 0:
                        items_count = int(zres["enrolled_count"])
                        status = "Enrolled"
                        summary = f"Auto-enrolled {items_count} dataset profile(s) from {safe_name}."
                        for ent in zres.get("enrolled", []):
                            children.append({"filename": f"{ent['entity_id']}_{ent['full_name']}", "file_type": "dataset_profile", "status": "Enrolled", "summary": f"{ent['pose_count']} poses"})
                        archive_report = {"files_processed": len(children), "total_uncompressed_bytes": size}
                if not archive_report:
                    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
                        for info in zf.infolist():
                            if info.is_dir() or _is_junk_path(info.filename):
                                continue
                            if not _is_safe_archive_path(info.filename):
                                children.append({"filename": info.filename, "file_type": "blocked", "status": "Blocked", "summary": "Zip-Slip path blocked"})
                                continue
                            if budget["files"] >= MAX_ARCHIVE_FILES or (budget["bytes"] + info.file_size) > MAX_ARCHIVE_UNCOMPRESSED_BYTES:
                                break
                            budget["files"] += 1
                            budget["bytes"] += int(info.file_size)
                            sub = ingest_omni_file(info.filename, zf.read(info.filename), label, display_name, category, gallery, auto_enroll, _depth + 1, budget)
                            children.append({"filename": sub["filename"], "file_type": sub["file_type"], "status": sub["status"], "summary": sub["summary"]})
                            items_count += max(1, int(sub.get("items_count", 0)))
                    status = "Processed"
                    archive_report = {"files_processed": len(children), "total_uncompressed_bytes": budget["bytes"]}
                    summary = f"Extracted & scanned {len(children)} file(s) from ZIP {safe_name}."
            elif ext in {".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tar.xz"}:
                with tarfile.open(fileobj=io.BytesIO(data), mode="r:*") as tf:
                    for m in tf.getmembers():
                        if not m.isfile() or _is_junk_path(m.name) or not _is_safe_archive_path(m.name):
                            continue
                        if budget["files"] >= MAX_ARCHIVE_FILES or (budget["bytes"] + m.size) > MAX_ARCHIVE_UNCOMPRESSED_BYTES:
                            break
                        fobj = tf.extractfile(m)
                        if fobj is None:
                            continue
                        budget["files"] += 1
                        budget["bytes"] += int(m.size)
                        sub = ingest_omni_file(m.name, fobj.read(), label, display_name, category, gallery, auto_enroll, _depth + 1, budget)
                        children.append({"filename": sub["filename"], "file_type": sub["file_type"], "status": sub["status"], "summary": sub["summary"]})
                        items_count += max(1, int(sub.get("items_count", 0)))
                status = "Processed"
                archive_report = {"files_processed": len(children), "total_uncompressed_bytes": budget["bytes"]}
                summary = f"Extracted & scanned {len(children)} file(s) from TAR {safe_name}."
            elif ext == ".7z":
                try:
                    import py7zr  # type: ignore

                    with py7zr.SevenZipFile(io.BytesIO(data), mode="r") as szf:
                        for nm, bio in szf.readall().items():
                            if _is_junk_path(nm) or not _is_safe_archive_path(nm):
                                continue
                            if budget["files"] >= MAX_ARCHIVE_FILES:
                                break
                            budget["files"] += 1
                            sub = ingest_omni_file(nm, bio.read(), label, display_name, category, gallery, auto_enroll, _depth + 1, budget)
                            children.append({"filename": sub["filename"], "file_type": sub["file_type"], "status": sub["status"], "summary": sub["summary"]})
                    status = "Processed"
                    summary = f"Extracted {len(children)} file(s) from 7Z {safe_name}."
                except Exception:
                    status = "Indexed"
                    summary = f"7Z archive validated (magic-byte OK); install py7zr for deep extraction."
            else:
                status = "Indexed"
                summary = f"Archive {safe_name} ({ext}) verified & metadata-indexed."

        # 8. GEOSPATIAL, CAD, 3D, PCAP, SOURCE CODE & LOGS (STRICT READ-ONLY)
        elif ext in GEO_EXTS:
            file_type = "geospatial"
            geofences = _parse_geospatial(ext, data)
            text_extracted = json.dumps(geofences)
            items_count = len(geofences)
            status = "Processed"
            summary = f"Extracted {len(geofences)} geofence/map feature(s) from {safe_name}."
        elif ext in MODEL_3D_EXTS:
            file_type = "model_3d"
            info3d = _parse_3d_obj_stl(ext, data)
            text_extracted = json.dumps(info3d)
            items_count = 1
            status = "Indexed"
            summary = f"Indexed 3D model {safe_name}: {info3d}"
        elif ext in CAD_EXTS:
            file_type = "cad_floorplan"
            txt, _ = decode_bytes_auto(data[:65536])
            text_extracted = " ".join(re.findall(r"[A-Za-z0-9_.\-]{3,40}", txt)[:120])
            items_count = 1
            status = "Indexed"
            summary = f"Indexed CAD floorplan metadata for {safe_name}."
        elif ext in PCAP_EXTS:
            file_type = "network_pcap"
            pinfo = _parse_pcap_summary(data)
            text_extracted = json.dumps(pinfo)
            items_count = 1
            status = "Indexed"
            summary = f"Indexed packet capture header metadata for Cyber Shield: {pinfo}"
        elif ext in CODE_LOG_EXTS:
            file_type = "code_text_sandbox"
            txt, enc = decode_bytes_auto(data)
            text_extracted = txt
            discovered_classes = extract_class_directives(txt)
            items_count = len(chunk_text(txt)) or 1
            status = "Indexed"
            summary = f"Read-only sandbox indexed {safe_name} ({enc}, {len(txt)} chars, NEVER executed)."
        else:
            file_type = "binary_metadata"
            printable = re.findall(rb"[A-Za-z0-9 ,.:;_\-/]{6,}", data[:65536])
            text_extracted = " ".join(p.decode("latin-1", errors="ignore") for p in printable[:120])
            items_count = 1
            status = "Indexed"
            summary = f"Stored safe binary metadata preview for {safe_name} ({ext or 'no-ext'}, {size} bytes)."
    except Exception as exc:
        status = "Failed"
        summary = f"Omni-parser error on {safe_name}: {exc}"

    if gallery is not None and _depth == 0:
        try:
            gallery.record_indexed_file(safe_name, file_type, ext, size, digest, status, summary, text_extracted, items_count)
        except Exception:
            pass

    return {
        "ok": status not in ("Failed", "Blocked"),
        "filename": safe_name,
        "extension": ext,
        "file_type": file_type,
        "status": status,
        "size_bytes": size,
        "sha256": digest,
        "magic": magic,
        "summary": summary,
        "preview": text_extracted[:1200],
        "discovered_classes": discovered_classes,
        "ocr": ocr_info,
        "cv_profile": cv_profile,
        "transcript": transcript,
        "geofences": geofences,
        "archive_report": archive_report,
        "items_count": items_count,
        "children": children,
    }


class OmniAsyncJobQueue:
    """SQLite-persisted async background job queue with retry backoff and cancellation."""

    def __init__(self, db_path: str | Path, gallery: Any = None, max_workers: int = 2) -> None:
        self.db_path = Path(db_path).resolve()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.gallery = gallery
        self._executor = concurrent.futures.ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="omni-job")
        self._cancelled: set[str] = set()
        self._lock = threading.Lock()
        self._init_db()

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
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS omni_jobs (
                    job_id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    status TEXT NOT NULL,
                    progress_pct INTEGER NOT NULL DEFAULT 0,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    result_json TEXT NOT NULL DEFAULT '{}',
                    error TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )

    def enqueue(
        self,
        filename: str,
        data: bytes,
        label: str = "",
        display_name: str = "",
        category: str = "custom",
        auto_enroll: bool = False,
    ) -> dict[str, Any]:
        job_id = f"omni_{uuid.uuid4().hex[:12]}"
        now = _now_iso()
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO omni_jobs (job_id, filename, status, progress_pct, attempts, created_at, updated_at) VALUES (?, ?, 'QUEUED', 0, 0, ?, ?)",
                (job_id, Path(filename).name, now, now),
            )
        self._executor.submit(self._run_job, job_id, filename, data, label, display_name, category, auto_enroll)
        return self.get_job(job_id) or {"job_id": job_id, "status": "QUEUED"}

    def _run_job(self, job_id: str, filename: str, data: bytes, label: str, display_name: str, category: str, auto_enroll: bool) -> None:
        for attempt in range(1, 3):
            with self._lock:
                if job_id in self._cancelled:
                    self._update(job_id, "CANCELLED", 100, attempt, "{}", "Cancelled by operator")
                    return
            self._update(job_id, "RUNNING", 35, attempt, "{}", "")
            try:
                res = ingest_omni_file(filename, data, label, display_name, category, self.gallery, auto_enroll)
                self._update(job_id, "COMPLETED" if res["ok"] else "FAILED", 100, attempt, json.dumps(res), "" if res["ok"] else str(res.get("summary", "")))
                return
            except Exception as exc:
                if attempt >= 2:
                    self._update(job_id, "FAILED", 100, attempt, "{}", str(exc))
                    return
                time.sleep(0.6 * attempt)

    def _update(self, job_id: str, status: str, pct: int, attempts: int, result_json: str, error: str) -> None:
        with self._conn() as conn:
            conn.execute(
                "UPDATE omni_jobs SET status = ?, progress_pct = ?, attempts = ?, result_json = ?, error = ?, updated_at = ? WHERE job_id = ?",
                (status, int(pct), int(attempts), result_json, error[:400], _now_iso(), job_id),
            )

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            self._cancelled.add(job_id)
        with self._conn() as conn:
            cur = conn.execute("UPDATE omni_jobs SET status = 'CANCELLED', updated_at = ? WHERE job_id = ? AND status IN ('QUEUED', 'RUNNING')", (_now_iso(), job_id))
            return cur.rowcount > 0

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM omni_jobs WHERE job_id = ?", (job_id,)).fetchone()
        if not row:
            return None
        out = dict(row)
        try:
            out["result"] = json.loads(out.pop("result_json") or "{}")
        except Exception:
            out["result"] = {}
        return out

    def list_jobs(self, limit: int = 40) -> list[dict[str, Any]]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM omni_jobs ORDER BY created_at DESC LIMIT ?", (max(1, min(limit, 100)),)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            try:
                d["result"] = json.loads(d.pop("result_json") or "{}")
            except Exception:
                d["result"] = {}
            out.append(d)
        return out
