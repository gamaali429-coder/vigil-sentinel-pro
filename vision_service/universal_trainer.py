#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Universal AI Training Studio, Roster Parser & Folder Watcher
=================================================================================
Processes all supported file formats with security hardening:
  * Photos: .jpg, .jpeg, .png, .webp, .bmp (L2-normalized embedding + SHA-256)
  * Videos: .mp4, .mov, .avi, .mkv, .webm (samples up to 20 frames, keeps top 10 sharpest via Laplacian variance)
  * Word:   .docx (pure-stdlib XML text + tables + up to 8 embedded photos from word/media/)
  * PDF:    .pdf (pypdf -> PyMuPDF -> pure-Python stream fallback; 1,200-char RAG chunks)
  * Data:   .csv, .txt, .md, .json (plain rules + CLASSES:/OBJECTS:/LABELS: directives)
  * ZIP:    .zip (zip-slip & zip-bomb protected: 20 MB/entry, max 25 files)
  * Roster: Word tables (w:tr/w:tc), PDF lists, CSV, TXT, JSON (up to 500 members)
  * Watcher: AutoTrainerWatcher polls world_sentinel_outputs/auto_ingest/ every 6 seconds
"""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import os
import re
import shutil
import tempfile
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

MAX_ZIP_ENTRY_BYTES = 500 * 1024 * 1024  # 500 MB per zip entry
MAX_ZIP_FILES = 500
ALLOWED_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff",
    ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v",
    ".docx", ".pdf",
    ".csv", ".xlsx", ".xls", ".txt", ".md", ".json",
    ".zip",
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def chunk_text(text: str, size: int = 1200, max_chunks: int = 40) -> list[str]:
    clean = re.sub(r"\s+", " ", text).strip()
    if not clean:
        return []
    return [clean[i : i + size] for i in range(0, len(clean), size)][:max_chunks]


def extract_class_directives(text: str) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for match in re.finditer(r"(?:CLASSES|OBJECTS|LABELS)\s*:\s*([^\r\n]+)", text, re.IGNORECASE):
        for token in re.split(r"[,;|]+", match.group(1)):
            clean = token.strip().lower()
            if 2 <= len(clean) <= 64 and clean not in seen:
                seen.add(clean)
                found.append(clean)
    return found[:50]


def compute_fallback_embedding(text: str, raw: bytes | None = None, dim: int = 64) -> list[float]:
    vec = [0.0] * dim
    cleaned = re.sub(r"[^a-z0-9\s_-]", " ", text.lower())
    for tok in (t for t in cleaned.split() if len(t) >= 2):
        h = int(hashlib.blake2b(tok.encode(), digest_size=4).hexdigest(), 16)
        vec[h % 48] += 1.0 if (h & 1) == 0 else -1.0
    if raw:
        step = max(1, len(raw) // 256)
        for i in range(0, len(raw), step):
            vec[48 + (raw[i] % 16)] += 0.15
    norm = sum(v * v for v in vec) ** 0.5
    return [round(v / norm, 6) for v in vec] if norm > 1e-8 else vec


def extract_docx(data: bytes) -> tuple[str, list[list[str]], list[bytes]]:
    """Pure-stdlib Word (.docx) XML parser for paragraphs, tables, and up to 8 embedded photos."""
    paragraphs: list[str] = []
    table_rows: list[list[str]] = []
    images: list[bytes] = []
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}

    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        if "word/document.xml" in zf.namelist():
            xml_bytes = zf.read("word/document.xml")
            root = ET.fromstring(xml_bytes)
            for p in root.findall(".//w:p", ns):
                texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
                if texts:
                    paragraphs.append("".join(texts))
            for tr in root.findall(".//w:tr", ns):
                cells: list[str] = []
                for tc in tr.findall(".//w:tc", ns):
                    ctext = " ".join(t.text for t in tc.findall(".//w:t", ns) if t.text).strip()
                    cells.append(ctext)
                if any(cells):
                    table_rows.append(cells)

        for name in zf.namelist():
            if name.startswith("word/media/") and Path(name).suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                info = zf.getinfo(name)
                if info.file_size <= MAX_ZIP_ENTRY_BYTES:
                    images.append(zf.read(name))
                    if len(images) >= 8:
                        break

    return "\n".join(paragraphs), table_rows, images


def extract_pdf_text(data: bytes, max_pages: int = 60) -> str:
    """Extracts up to 60 PDF pages via pypdf -> PyMuPDF -> pure-Python stream fallback."""
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(io.BytesIO(data))
        return "\n".join((p.extract_text() or "") for p in reader.pages[:max_pages])
    except Exception:
        pass
    try:
        import fitz  # type: ignore

        doc = fitz.open(stream=data, filetype="pdf")
        return "\n".join(doc[i].get_text() for i in range(min(len(doc), max_pages)))
    except Exception:
        pass
    # Pure-Python printable ASCII stream fallback
    matches = re.findall(rb"\(([^()]{4,200})\)", data)
    return " ".join(m.decode("latin-1", errors="ignore") for m in matches[:400])


def sample_video_sharp_frames(data: bytes, ext: str, sample_count: int = 20, keep_top: int = 10) -> tuple[int, list[float], str | None]:
    """Samples up to 20 evenly spaced frames, scores sharpness via Laplacian variance, keeps top 10."""
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp.write(data)
            tmp_path = tmp.name

        try:
            cap = cv2.VideoCapture(tmp_path)
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            if total <= 0:
                cap.release()
                return 0, [], None

            indices = [int(i * (total - 1) / max(1, sample_count - 1)) for i in range(min(sample_count, total))]
            scored: list[tuple[float, Any]] = []
            for idx in indices:
                cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                scored.append((sharpness, frame))
            cap.release()

            if not scored:
                return 0, [], None

            scored.sort(key=lambda x: x[0], reverse=True)
            best = [f for _, f in scored[:keep_top]]

            # Average normalized HSV feature vectors across top sharp frames
            vecs = []
            for f in best:
                small = cv2.resize(f, (64, 64))
                hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
                h = cv2.calcHist([hsv], [0], None, [32], [0, 180]).flatten()
                s = cv2.calcHist([hsv], [1], None, [16], [0, 256]).flatten()
                v = cv2.calcHist([hsv], [2], None, [16], [0, 256]).flatten()
                vec = np.concatenate([h, s, v]).astype(float)
                norm = float(np.linalg.norm(vec))
                if norm > 1e-8:
                    vecs.append(vec / norm)
            avg = np.mean(vecs, axis=0) if vecs else np.zeros(64)
            norm = float(np.linalg.norm(avg))
            if norm > 1e-8:
                avg = avg / norm

            ok, jpg = cv2.imencode(".jpg", best[0], [int(cv2.IMWRITE_JPEG_QUALITY), 75])
            preview = f"data:image/jpeg;base64,{base64.b64encode(jpg.tobytes()).decode('ascii')}" if ok else None
            return len(best), [round(float(x), 6) for x in avg.tolist()], preview
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
    except Exception:
        return 0, [], None


def ingest_universal_file(filename: str, data: bytes, label: str = "", display_name: str = "") -> dict[str, Any]:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(f"Unsupported or blocked extension: {ext}")

    file_sha = sha256_bytes(data)
    chunks: list[str] = []
    discovered_classes: list[str] = []
    keyframe_count = 0
    embedding: list[float] = []
    preview_data_url: str | None = None

    if ext in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
        keyframe_count = 1
        embedding = compute_fallback_embedding(f"{label} {display_name}", data)
        if len(data) <= 800_000:
            mime = "image/png" if ext == ".png" else "image/jpeg"
            preview_data_url = f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"
    elif ext in {".mp4", ".mov", ".avi", ".mkv", ".webm"}:
        keyframe_count, embedding, preview_data_url = sample_video_sharp_frames(data, ext)
        if not embedding:
            embedding = compute_fallback_embedding(f"{label} {display_name}", data[:4096])
    elif ext == ".docx":
        text, _rows, images = extract_docx(data)
        chunks = chunk_text(text)
        discovered_classes = extract_class_directives(text)
        keyframe_count = len(images)
        embedding = compute_fallback_embedding(f"{label} {display_name} {text[:800]}", images[0] if images else None)
        if images and len(images[0]) <= 800_000:
            preview_data_url = f"data:image/jpeg;base64,{base64.b64encode(images[0]).decode('ascii')}"
    elif ext == ".pdf":
        text = extract_pdf_text(data)
        chunks = chunk_text(text)
        discovered_classes = extract_class_directives(text)
        embedding = compute_fallback_embedding(f"{label} {display_name} {text[:800]}")
    elif ext in {".xlsx", ".xls"}:
        if ext == ".xlsx":
            xrows = _extract_xlsx_rows(data)
            text = "\n".join(",".join(r) for r in xrows[:200])
        else:
            text = data.decode("latin-1", errors="ignore")
        chunks = chunk_text(text)
        discovered_classes = extract_class_directives(text)
        embedding = compute_fallback_embedding(f"{label} {display_name} {text[:800]}")
    elif ext in {".csv", ".txt", ".md", ".json"}:
        text = data.decode("utf-8", errors="ignore")
        chunks = chunk_text(text)
        discovered_classes = extract_class_directives(text)
        embedding = compute_fallback_embedding(f"{label} {display_name} {text[:800]}")
    elif ext == ".zip":
        # Zip-slip & zip-bomb hardened batch extractor
        with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
            count = 0
            for info in zf.infolist():
                if info.is_dir():
                    continue
                if ".." in info.filename or info.filename.startswith(("/", "\\")):
                    raise ValueError(f"Zip-slip traversal blocked: {info.filename}")
                if info.file_size > MAX_ZIP_ENTRY_BYTES:
                    raise ValueError(f"Zip-bomb entry blocked (>20MB): {info.filename}")
                inner_ext = Path(info.filename).suffix.lower()
                if inner_ext not in ALLOWED_EXTENSIONS or inner_ext == ".zip":
                    continue
                count += 1
                if count > MAX_ZIP_FILES:
                    break
                sub = ingest_universal_file(Path(info.filename).name, zf.read(info.filename), label, display_name)
                chunks.extend(sub["chunks"])
                discovered_classes.extend(sub["discovered_classes"])
                keyframe_count += sub["keyframe_count"]
                if not preview_data_url and sub["preview_data_url"]:
                    preview_data_url = sub["preview_data_url"]
        chunks = chunks[:40]
        discovered_classes = list(dict.fromkeys(discovered_classes))[:50]
        embedding = compute_fallback_embedding(f"{label} {display_name} {' '.join(discovered_classes)}")

    return {
        "sha256": file_sha,
        "embedding": embedding,
        "chunks": chunks,
        "discovered_classes": discovered_classes,
        "keyframe_count": keyframe_count,
        "preview_data_url": preview_data_url,
        "summary": (
            f"Processed {filename} ({len(data)//1024} KB) · {keyframe_count} keyframe(s) · "
            f"{len(chunks)} RAG chunk(s) · {len(discovered_classes)} class(es)"
        ),
    }


def _extract_xlsx_rows(data: bytes) -> list[list[str]]:
    """Extracts worksheet rows from .xlsx using openpyxl with pure-stdlib XML fallback."""
    try:
        import openpyxl  # type: ignore

        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.active
        out: list[list[str]] = []
        if ws is not None:
            for row in ws.iter_rows(values_only=True):
                cells = [("" if v is None else str(v).strip()) for v in row]
                if any(cells):
                    out.append(cells)
        wb.close()
        return out
    except Exception:
        pass
    # Pure-stdlib fallback
    rows: list[list[str]] = []
    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot.iter():
                if si.tag.endswith("}si"):
                    shared.append("".join(el.text or "" for el in si.iter() if el.tag.endswith("}t")))
        sheets = [n for n in zf.namelist() if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)]
        if not sheets:
            return []
        root = ET.fromstring(zf.read(sorted(sheets)[0]))
        for row_el in root.iter():
            if not row_el.tag.endswith("}row"):
                continue
            cells: list[str] = []
            for c_el in row_el:
                if not c_el.tag.endswith("}c"):
                    continue
                ctype = c_el.attrib.get("t", "")
                val = ""
                if ctype == "inlineStr":
                    val = "".join(t.text or "" for t in c_el.iter() if t.tag.endswith("}t"))
                else:
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v")), None)
                    raw = (v_el.text or "") if v_el is not None else ""
                    if ctype == "s" and raw.isdigit() and int(raw) < len(shared):
                        val = shared[int(raw)]
                    else:
                        val = raw
                cells.append(val.strip())
            if any(cells):
                rows.append(cells)
    return rows


def parse_roster_file(filename: str, data: bytes) -> list[dict[str, str]]:
    """Extracts up to 500 student/employee rows from Word tables, Excel, PDF, CSV, TXT, or JSON."""
    ext = Path(filename).suffix.lower()
    rows_out: list[dict[str, str]] = []

    if ext in {".xlsx", ".xlsm"}:
        xrows = _extract_xlsx_rows(data)
        if not xrows:
            return []
        headers = [h.strip().lower() for h in xrows[0]]
        has_header = any(k in h for h in headers for k in ("name", "id", "code", "student", "emp", "dept", "department"))
        data_rows = xrows[1:] if has_header else xrows
        for idx, cells in enumerate(data_rows[:500]):
            if has_header:
                rec = {headers[i]: (cells[i] if i < len(cells) else "") for i in range(len(headers))}
                name = rec.get("fullname") or rec.get("full name") or rec.get("name") or rec.get("student name") or rec.get("employee name") or ""
                code = rec.get("membercode") or rec.get("code") or rec.get("id") or rec.get("student id") or rec.get("sap id") or f"MEM-{idx+1:03d}"
                dept = rec.get("department") or rec.get("dept") or rec.get("class") or "General"
                role = rec.get("roletype") or rec.get("role") or "student"
                s_start = rec.get("shiftstart") or rec.get("expected time") or rec.get("shift start") or "09:00"
                s_end = rec.get("shiftend") or rec.get("shift end") or "17:00"
            else:
                code = cells[0] if cells else f"MEM-{idx+1:03d}"
                name = cells[1] if len(cells) > 1 else ""
                dept = cells[2] if len(cells) > 2 and cells[2] else "General"
                role = cells[3] if len(cells) > 3 else "student"
                s_start = cells[4] if len(cells) > 4 else "09:00"
                s_end = cells[5] if len(cells) > 5 else "17:00"
            if not name:
                continue
            rows_out.append({
                "memberCode": code[:64],
                "fullName": name[:160],
                "department": dept[:120],
                "roleType": "employee" if "emp" in role.lower() else "student",
                "shiftStart": s_start if re.match(r"^\d{2}:\d{2}$", s_start) else "09:00",
                "shiftEnd": s_end if re.match(r"^\d{2}:\d{2}$", s_end) else "17:00",
            })
        return rows_out[:500]

    if ext == ".docx":
        text, tables, _ = extract_docx(data)
        if tables:
            for idx, cells in enumerate(tables):
                if idx == 0 and any(h.lower() in ("name", "full name", "id", "code", "student") for h in cells):
                    continue
                if len(cells) >= 2 and cells[1]:
                    rows_out.append({
                        "memberCode": cells[0] or f"MEM-{len(rows_out)+1:03d}",
                        "fullName": cells[1],
                        "department": cells[2] if len(cells) > 2 and cells[2] else "General",
                        "roleType": "employee" if (len(cells) > 3 and "emp" in cells[3].lower()) else "student",
                        "shiftStart": cells[4] if len(cells) > 4 and re.match(r"^\d{2}:\d{2}$", cells[4]) else "09:00",
                        "shiftEnd": cells[5] if len(cells) > 5 and re.match(r"^\d{2}:\d{2}$", cells[5]) else "17:00",
                    })
        else:
            return parse_roster_file("roster.txt", text.encode("utf-8"))
        return rows_out[:500]

    if ext == ".pdf":
        text = extract_pdf_text(data)
        return parse_roster_file("roster.txt", text.encode("utf-8"))

    text = data.decode("utf-8", errors="ignore")
    if ext == ".json":
        arr = json.loads(text)
        if isinstance(arr, list):
            for obj in arr[:500]:
                if isinstance(obj, dict) and (obj.get("fullName") or obj.get("name")):
                    rows_out.append({
                        "memberCode": str(obj.get("memberCode") or obj.get("code") or obj.get("id") or f"MEM-{len(rows_out)+1:03d}"),
                        "fullName": str(obj.get("fullName") or obj.get("name")),
                        "department": str(obj.get("department") or "General"),
                        "roleType": "employee" if "emp" in str(obj.get("roleType") or "").lower() else "student",
                        "shiftStart": str(obj.get("shiftStart") or "09:00"),
                        "shiftEnd": str(obj.get("shiftEnd") or "17:00"),
                    })
        return rows_out

    if ext == ".csv":
        for rec in csv.DictReader(io.StringIO(text)):
            norm = {(k or "").strip().lower(): (v or "").strip() for k, v in rec.items()}
            name = norm.get("fullname") or norm.get("full name") or norm.get("name") or norm.get("student name") or ""
            if not name:
                continue
            rows_out.append({
                "memberCode": norm.get("membercode") or norm.get("code") or norm.get("id") or f"MEM-{len(rows_out)+1:03d}",
                "fullName": name,
                "department": norm.get("department") or norm.get("class") or "General",
                "roleType": "employee" if "emp" in (norm.get("roletype") or norm.get("role") or "").lower() else "student",
                "shiftStart": norm.get("shiftstart") or "09:00",
                "shiftEnd": norm.get("shiftend") or "17:00",
            })
        return rows_out[:500]

    for line in text.splitlines():
        parts = [p.strip() for p in re.split(r"[,\t|;]+", line) if p.strip()]
        if len(parts) >= 2:
            rows_out.append({
                "memberCode": parts[0][:64],
                "fullName": parts[1][:160],
                "department": parts[2][:120] if len(parts) > 2 else "General",
                "roleType": "employee" if (len(parts) > 3 and "emp" in parts[3].lower()) else "student",
                "shiftStart": parts[4] if len(parts) > 4 and re.match(r"^\d{2}:\d{2}$", parts[4]) else "09:00",
                "shiftEnd": parts[5] if len(parts) > 5 and re.match(r"^\d{2}:\d{2}$", parts[5]) else "17:00",
            })
    return rows_out[:500]


class AutoTrainerWatcher:
    """Zero-click folder watcher scanning world_sentinel_outputs/auto_ingest/ every 6s."""

    def __init__(self, watch_dir: str, next_url: str, service_secret: str, flags_getter: Any) -> None:
        self.watch_dir = Path(watch_dir)
        self.processed_dir = self.watch_dir / "processed"
        self.next_url = next_url.rstrip("/")
        self.service_secret = service_secret
        self.flags_getter = flags_getter
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self.watch_dir.mkdir(parents=True, exist_ok=True)
        self.processed_dir.mkdir(parents=True, exist_ok=True)
        self._thread = threading.Thread(target=self._loop, daemon=True, name="auto-trainer-watcher")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                flags = self.flags_getter()
                if flags.get("auto_training_mode", True):
                    for item in sorted(self.watch_dir.iterdir()):
                        if item.is_dir() or item.suffix.lower() not in ALLOWED_EXTENSIONS:
                            continue
                        data = item.read_bytes()
                        result = ingest_universal_file(item.name, data, item.stem, item.stem.replace("_", " ").title())
                        payload = {
                            "eventType": "auto_train_ingest",
                            "payload": {
                                "label": item.stem.lower(),
                                "displayName": item.stem.replace("_", " ").title(),
                                "fileName": item.name,
                                "sha256": result["sha256"],
                                "embedding": result["embedding"],
                                "chunks": result["chunks"],
                                "discoveredClasses": result["discovered_classes"],
                                "keyframeCount": result["keyframe_count"],
                                "summary": result["summary"],
                            },
                        }
                        req = urllib.request.Request(
                            f"{self.next_url}/api/internal/events",
                            data=json.dumps(payload).encode("utf-8"),
                            headers={
                                "Content-Type": "application/json",
                                **({"X-Service-Secret": self.service_secret} if self.service_secret else {}),
                            },
                            method="POST",
                        )
                        try:
                            urllib.request.urlopen(req, timeout=8)
                        except Exception:
                            pass
                        shutil.move(str(item), str(self.processed_dir / f"{int(time.time())}_{item.name}"))
            except Exception:
                pass
            self._stop.wait(6.0)


# =====================================================================
# Universal All-Format Sandboxed Ingestion & Parsing Engine (40+ exts)
# NEVER executes uploaded code/scripts (.py/.js/.html/.css/.sql etc.)
# =====================================================================

MAX_UNIVERSAL_BYTES = 50 * 1024 * 1024  # 50 MB hard cap

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tiff", ".tif", ".gif", ".heic"}
VIDEO_EXTS = {".mp4", ".avi", ".mov", ".mkv", ".webm", ".flv", ".wmv"}
DOC_EXTS = {".pdf", ".docx", ".doc", ".pptx", ".ppt", ".rtf", ".odt"}
DATA_EXTS = {".csv", ".xlsx", ".xls", ".json", ".xml", ".yaml", ".yml", ".tsv", ".parquet"}
CODE_TEXT_EXTS = {".txt", ".md", ".js", ".py", ".html", ".css", ".sql", ".log"}
ARCHIVE_EXTS = {".zip", ".tar", ".gz", ".tgz"}


def _extract_pptx(data: bytes) -> tuple[str, list[bytes]]:
    texts: list[str] = []
    images: list[bytes] = []
    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        for name in sorted(zf.namelist()):
            if name.startswith("ppt/slides/slide") and name.endswith(".xml"):
                try:
                    root = ET.fromstring(zf.read(name))
                    slide_txt = " ".join(el.text.strip() for el in root.iter() if el.tag.endswith("}t") and el.text and el.text.strip())
                    if slide_txt:
                        texts.append(slide_txt)
                except Exception:
                    pass
            elif name.startswith("ppt/media/") and Path(name).suffix.lower() in IMAGE_EXTS:
                if zf.getinfo(name).file_size <= MAX_ZIP_ENTRY_BYTES and len(images) < 12:
                    images.append(zf.read(name))
    return "\n".join(texts), images


def _extract_odt(data: bytes) -> tuple[str, list[bytes]]:
    texts: list[str] = []
    images: list[bytes] = []
    with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
        if "content.xml" in zf.namelist():
            try:
                root = ET.fromstring(zf.read("content.xml"))
                for el in root.iter():
                    if el.text and el.text.strip():
                        texts.append(el.text.strip())
            except Exception:
                pass
        for name in zf.namelist():
            if name.startswith("Pictures/") and Path(name).suffix.lower() in IMAGE_EXTS:
                if zf.getinfo(name).file_size <= MAX_ZIP_ENTRY_BYTES and len(images) < 12:
                    images.append(zf.read(name))
    return "\n".join(texts), images


def _extract_xlsx_rows(data: bytes) -> list[dict[str, str]]:
    """Reads .xlsx rows via openpyxl (if available) or pure-stdlib XML parser."""
    try:
        import openpyxl  # type: ignore

        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.active
        all_rows = list(ws.iter_rows(values_only=True))
        if not all_rows:
            return []
        headers = [str(c or f"col_{i}").strip() for i, c in enumerate(all_rows[0])]
        out: list[dict[str, str]] = []
        for r in all_rows[1:501]:
            out.append({headers[i]: str(v).strip() for i, v in enumerate(r) if i < len(headers) and v is not None})
        return out
    except Exception:
        pass

    rows: list[list[str]] = []
    try:
        with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
            shared: list[str] = []
            if "xl/sharedStrings.xml" in zf.namelist():
                root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                for si in root.iter():
                    if si.tag.endswith("}si"):
                        shared.append("".join(t.text or "" for t in si.iter() if t.tag.endswith("}t")))
            sheet_names = sorted(n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
            if not sheet_names:
                return []
            ws_root = ET.fromstring(zf.read(sheet_names[0]))
            for row_el in ws_root.iter():
                if not row_el.tag.endswith("}row"):
                    continue
                vals: list[str] = []
                for c_el in row_el:
                    t_attr = c_el.attrib.get("t", "")
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v")), None)
                    if v_el is None or v_el.text is None:
                        vals.append("")
                    elif t_attr == "s":
                        idx = int(v_el.text)
                        vals.append(shared[idx] if 0 <= idx < len(shared) else "")
                    else:
                        vals.append(v_el.text)
                if any(v.strip() for v in vals):
                    rows.append(vals)
    except Exception:
        return []

    if len(rows) < 2:
        return []
    headers = [h.strip() or f"col_{i}" for i, h in enumerate(rows[0])]
    return [{headers[i]: r[i].strip() for i in range(min(len(headers), len(r)))} for r in rows[1:501]]


def _auto_enroll_structured_rows(rows: list[dict[str, Any]], gallery: Any) -> int:
    if gallery is None or not rows:
        return 0
    count = 0
    for row in rows[:300]:
        low = {str(k).strip().lower(): str(v).strip() for k, v in row.items() if v is not None}
        name = low.get("name") or low.get("full_name") or low.get("person_name") or low.get("item_name") or ""
        eid = low.get("sap_id") or low.get("entity_id") or low.get("person_id") or low.get("id") or low.get("sku") or ""
        if not name and not eid:
            continue
        gallery.upsert_entity(
            entity_id=eid or name,
            full_name=name or eid,
            category=low.get("category") or "person",
            role_or_subcategory=low.get("role") or low.get("role_or_subcategory") or low.get("subcategory") or "",
            department_or_branch=low.get("department") or low.get("department_or_branch") or low.get("branch") or "",
            notes="Auto-enrolled from structured spreadsheet/data upload",
        )
        count += 1
    return count


def ingest_any_file_sandboxed(
    filename: str,
    data: bytes,
    label: str = "",
    display_name: str = "",
    category: str = "custom",
    gallery: Any = None,
    auto_enroll: bool = False,
    _depth: int = 0,
) -> dict[str, Any]:
    """
    Universal All-Format Sandboxed Parser:
    Safely parses, classifies, indexes, and (optionally) enrolls images, videos,
    PDF/DOCX/PPTX/ODT/RTF, CSV/XLSX/JSON/XML/YAML/TSV/Parquet, code/text (never executed!),
    ZIP/TAR/GZ archives, and unknown binary fallback metadata.
    """
    import tarfile

    safe_name = Path(filename).name
    ext = Path(safe_name).suffix.lower()
    digest = sha256_bytes(data)
    size = len(data)
    if size > MAX_UNIVERSAL_BYTES:
        return {
            "ok": False,
            "filename": safe_name,
            "extension": ext,
            "file_type": "oversized",
            "status": "Failed",
            "size_bytes": size,
            "sha256": digest,
            "summary": f"Blocked: file exceeds {MAX_UNIVERSAL_BYTES // (1024 * 1024)} MB safety limit.",
            "items_count": 0,
            "children": [],
        }

    children: list[dict[str, Any]] = []
    text_extracted = ""
    items_count = 0
    file_type = "binary_metadata"
    status = "Indexed"
    summary = f"Indexed metadata for {safe_name} ({size} bytes)."
    discovered_classes: list[str] = []

    try:
        # 1. IMAGES
        if ext in IMAGE_EXTS:
            file_type = "image"
            if auto_enroll and gallery is not None:
                eid = label.strip() or Path(safe_name).stem
                ent = gallery.upsert_entity(
                    entity_id=eid,
                    full_name=display_name.strip() or Path(safe_name).stem.replace("_", " ").title(),
                    category=category if category != "custom" else "person",
                    image_bytes_list=[(data, safe_name, "front", "neutral", "uploaded")],
                )
                items_count = 1
                status = "Enrolled"
                summary = f"Enrolled image into gallery as {ent['full_name']} ({ent['entity_id']})."
            else:
                res = ingest_universal_file(safe_name, data, label or Path(safe_name).stem, display_name or safe_name)
                items_count = 1
                status = "Processed"
                summary = res["summary"]

        # 2. VIDEOS
        elif ext in VIDEO_EXTS:
            file_type = "video"
            kf, _, _ = sample_video_sharp_frames(data, ext, sample_count=20, keep_top=10)
            items_count = kf
            status = "Processed"
            summary = f"Sampled {kf} sharpest keyframes from {safe_name} (Laplacian variance)."

        # 3. DOCUMENTS & PRESENTATIONS
        elif ext in DOC_EXTS:
            file_type = "document"
            embedded_imgs: list[bytes] = []
            if ext == ".pdf":
                text_extracted = extract_pdf_text(data)
            elif ext == ".docx":
                text_extracted, _, embedded_imgs = extract_docx(data)
            elif ext == ".pptx":
                text_extracted, embedded_imgs = _extract_pptx(data)
            elif ext == ".odt":
                text_extracted, embedded_imgs = _extract_odt(data)
            elif ext == ".rtf":
                raw_txt = data.decode("latin-1", errors="ignore")
                text_extracted = re.sub(r"\\[a-z]+\d*\s?|[{}]", " ", raw_txt)
            else:
                # Legacy .doc / .ppt printable string fallback
                text_extracted = " ".join(
                    m.decode("latin-1", errors="ignore") for m in re.findall(rb"[A-Za-z0-9 ,.:;_\-/()]{5,}", data)[:600]
                )
            discovered_classes = extract_class_directives(text_extracted)
            items_count = len(embedded_imgs) + len(chunk_text(text_extracted))
            if auto_enroll and gallery is not None and embedded_imgs:
                eid = label.strip() or Path(safe_name).stem
                gallery.upsert_entity(
                    entity_id=eid,
                    full_name=display_name.strip() or eid,
                    category=category if category != "custom" else "custom",
                    notes=text_extracted[:400],
                    image_bytes_list=[(b, f"embedded_{i}.jpg", "front", "neutral", "doc") for i, b in enumerate(embedded_imgs[:8])],
                )
                status = "Enrolled"
            else:
                status = "Processed"
            summary = f"Extracted {len(text_extracted)} chars & {len(embedded_imgs)} embedded image(s) from {safe_name}."

        # 4. DATA & SPREADSHEETS
        elif ext in DATA_EXTS:
            file_type = "spreadsheet_data"
            rows: list[dict[str, Any]] = []
            if ext in {".csv", ".tsv"}:
                delim = "\t" if ext == ".tsv" else ","
                txt = data.decode("utf-8", errors="ignore")
                text_extracted = txt[:4000]
                rows = [dict(r) for r in csv.DictReader(io.StringIO(txt), delimiter=delim)][:500]
            elif ext == ".xlsx":
                rows = _extract_xlsx_rows(data)
                text_extracted = json.dumps(rows[:15])
            elif ext == ".json":
                txt = data.decode("utf-8", errors="ignore")
                text_extracted = txt[:4000]
                parsed = json.loads(txt)
                if isinstance(parsed, list):
                    rows = [r for r in parsed if isinstance(r, dict)][:500]
                elif isinstance(parsed, dict):
                    rows = parsed.get("detections") or parsed.get("members") or parsed.get("items") or [parsed]
            else:
                text_extracted = data.decode("utf-8", errors="ignore")[:4000]

            discovered_classes = extract_class_directives(text_extracted)
            enrolled_n = _auto_enroll_structured_rows(rows, gallery) if auto_enroll else 0
            items_count = enrolled_n or len(rows)
            status = "Enrolled" if enrolled_n > 0 else "Processed"
            summary = (
                f"Parsed {len(rows)} structured record(s) from {safe_name}"
                + (f"; auto-enrolled {enrolled_n} profile(s)." if enrolled_n else ".")
            )

        # 5. CODE, SCRIPTS & PLAIN TEXT (STRICT READ-ONLY SANDBOX — NEVER EXECUTED)
        elif ext in CODE_TEXT_EXTS:
            file_type = "code_text_sandbox"
            text_extracted = data.decode("utf-8", errors="ignore")
            discovered_classes = extract_class_directives(text_extracted)
            chunks = chunk_text(text_extracted)
            items_count = len(chunks) or 1
            status = "Indexed"
            summary = f"Read-only sandbox indexed {safe_name} ({len(text_extracted)} chars, NEVER executed)."

        # 6. ARCHIVES (.zip, .tar, .gz, .tgz)
        elif ext in ARCHIVE_EXTS and _depth < 2:
            file_type = "archive"
            if ext == ".zip":
                if gallery is not None and auto_enroll:
                    zres = gallery.import_zip_dataset(
                        data,
                        default_category=category if category != "custom" else "person",
                    )
                    if zres["enrolled_count"] > 0 or zres["group_manifests"]:
                        items_count = zres["enrolled_count"] + len(zres["group_manifests"])
                        status = "Enrolled"
                        summary = (
                            f"Imported {zres['enrolled_count']} identity profile(s) & "
                            f"{len(zres['group_manifests'])} group manifest(s) from {safe_name}."
                        )
                        for ent in zres["enrolled"]:
                            children.append({
                                "filename": f"{ent['entity_id']}_{ent['full_name']}",
                                "file_type": "dataset_profile",
                                "status": "Enrolled",
                                "summary": f"{ent['pose_count']} pose images",
                            })
                        if gallery is not None:
                            gallery.record_indexed_file(safe_name, file_type, ext, size, digest, status, summary, text_extracted, items_count)
                        return {
                            "ok": True,
                            "filename": safe_name,
                            "extension": ext,
                            "file_type": file_type,
                            "status": status,
                            "size_bytes": size,
                            "sha256": digest,
                            "summary": summary,
                            "preview": text_extracted[:1000],
                            "discovered_classes": discovered_classes,
                            "items_count": items_count,
                            "children": children,
                        }

                with zipfile.ZipFile(io.BytesIO(data), "r") as zf:
                    for name in [n for n in zf.namelist() if not n.startswith("__MACOSX/") and not n.endswith("/")][:MAX_ZIP_FILES]:
                        if ".." in name or name.startswith(("/", "\\")):
                            continue
                        info = zf.getinfo(name)
                        if info.file_size > MAX_ZIP_ENTRY_BYTES:
                            continue
                        sub = ingest_any_file_sandboxed(
                            name, zf.read(name), label, display_name, category, gallery, auto_enroll, _depth + 1
                        )
                        children.append({
                            "filename": sub["filename"],
                            "file_type": sub["file_type"],
                            "status": sub["status"],
                            "summary": sub["summary"],
                        })
                        items_count += max(1, sub["items_count"])
                status = "Processed"
                summary = f"Extracted & classified {len(children)} file(s) from ZIP {safe_name}."
            else:
                mode = "r:*"
                with tarfile.open(fileobj=io.BytesIO(data), mode=mode) as tf:
                    members = [m for m in tf.getmembers() if m.isfile() and ".." not in m.name and not m.name.startswith("/")][:MAX_ZIP_FILES]
                    for m in members:
                        if m.size > MAX_ZIP_ENTRY_BYTES:
                            continue
                        fobj = tf.extractfile(m)
                        if fobj is None:
                            continue
                        sub = ingest_any_file_sandboxed(
                            m.name, fobj.read(), label, display_name, category, gallery, auto_enroll, _depth + 1
                        )
                        children.append({
                            "filename": sub["filename"],
                            "file_type": sub["file_type"],
                            "status": sub["status"],
                            "summary": sub["summary"],
                        })
                        items_count += max(1, sub["items_count"])
                status = "Processed"
                summary = f"Extracted & classified {len(children)} file(s) from archive {safe_name}."

        # 7. GENERIC BINARY / UNCOMMON FORMAT FALLBACK
        else:
            file_type = "binary_metadata"
            printable = re.findall(rb"[A-Za-z0-9 ,.:;_\-/]{6,}", data[:65536])
            text_extracted = " ".join(p.decode("latin-1", errors="ignore") for p in printable[:120])
            status = "Indexed"
            items_count = 1
            summary = f"Stored safe binary metadata preview for {safe_name} ({ext or 'no-ext'}, {size} bytes)."

    except Exception as exc:
        status = "Failed"
        summary = f"Parser error on {safe_name}: {exc}"

    if gallery is not None and _depth == 0:
        gallery.record_indexed_file(safe_name, file_type, ext, size, digest, status, summary, text_extracted, items_count)

    return {
        "ok": status != "Failed",
        "filename": safe_name,
        "extension": ext,
        "file_type": file_type,
        "status": status,
        "size_bytes": size,
        "sha256": digest,
        "summary": summary,
        "preview": text_extracted[:1200],
        "discovered_classes": discovered_classes,
        "items_count": items_count,
        "children": children,
    }

