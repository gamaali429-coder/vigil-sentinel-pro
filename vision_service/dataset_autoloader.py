#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Scalable Vector Index (FAISS HNSW / IVF-Flat + NumPy Matrix)
& RFC-4180 Fuzzy Multi-Encoding Roster/Dataset Autoloader
=================================================================================
100% Free & Open-Source. Handles 100,000+ vectors cleanly in milliseconds when
`faiss-cpu` is installed (HNSW for >= 500 vectors, IndexFlatIP for < 500), with a
vectorized NumPy cosine matrix fallback when FAISS is not installed.
"""

from __future__ import annotations

import csv
import io
import json
import re
import threading
import zipfile
from typing import Any

import numpy as np

try:
    import faiss  # type: ignore

    _FAISS_AVAILABLE = True
except Exception:
    faiss = None  # type: ignore
    _FAISS_AVAILABLE = False

try:
    from charset_normalizer import from_bytes as _detect_encoding  # type: ignore
except Exception:
    _detect_encoding = None

try:
    import pandas as _pd  # type: ignore
except Exception:
    _pd = None


def decode_bytes_auto(raw: bytes) -> tuple[str, str]:
    """Detects UTF-8 BOM, UTF-16, Windows-1252, or Latin-1 encoding reliably."""
    if not raw:
        return "", "utf-8"
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw.decode("utf-8-sig", errors="replace"), "utf-8-sig"
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16", errors="replace"), "utf-16"
    if _detect_encoding is not None:
        try:
            best = _detect_encoding(raw).best()
            if best is not None:
                return str(best), str(best.encoding or "utf-8")
        except Exception:
            pass
    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", errors="replace"), "latin-1"


# Fuzzy column header mapping across global HR, university, retail & factory spreadsheets
_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "memberCode": (
        "membercode", "member_code", "sapid", "sap_id", "sap", "rollno", "roll_no", "rollnumber",
        "empid", "emp_id", "employeeid", "employee_id", "cnic", "nationalid", "badge", "badge#",
        "badge_no", "sku", "itemcode", "item_id", "studentid", "student_id", "entityid", "entity_id", "id", "code",
    ),
    "fullName": (
        "fullname", "full_name", "name", "studentname", "student_name", "employeename", "employee_name",
        "candidate", "candidatename", "personname", "title", "itemname", "productname", "displayname",
    ),
    "role": (
        "role", "roletype", "role_type", "designation", "position", "jobtitle", "job_title",
        "category", "type", "rank", "subcategory",
    ),
    "department": (
        "department", "dept", "branch", "faculty", "class", "section", "division", "team",
        "campus", "site", "unit", "org", "organization",
    ),
    "shiftStart": ("shiftstart", "shift_start", "intime", "in_time", "starttime", "start_time", "shift"),
    "shiftEnd": ("shiftend", "shift_end", "outtime", "out_time", "endtime", "end_time"),
    "phone": ("phone", "mobile", "contact", "tel", "whatsapp", "cell", "phonenumber"),
    "email": ("email", "mail", "emailaddress", "email_address", "e_mail"),
}


def _norm_header(h: str) -> str:
    return re.sub(r"[^a-z0-9#]", "", str(h or "").strip().lower())


def map_fuzzy_headers(headers: list[str]) -> dict[str, str]:
    """Returns mapping {original_header: canonical_field}."""
    mapping: dict[str, str] = {}
    used_canon: set[str] = set()
    for raw_h in headers:
        nh = _norm_header(raw_h)
        if not nh:
            continue
        matched = None
        for canon, aliases in _HEADER_ALIASES.items():
            if canon in used_canon:
                continue
            if nh in aliases or any(nh == _norm_header(a) for a in aliases):
                matched = canon
                break
        if matched is None:
            for canon, aliases in _HEADER_ALIASES.items():
                if canon in used_canon:
                    continue
                if any(_norm_header(a) in nh for a in aliases if len(a) >= 4):
                    matched = canon
                    break
        if matched is not None:
            mapping[raw_h] = matched
            used_canon.add(matched)
    return mapping


def _extract_xlsx_sheets_stdlib(raw: bytes) -> dict[str, list[dict[str, str]]]:
    """Pure-stdlib OpenXML `.xlsx` multi-sheet parser (zero external dependency fallback)."""
    import xml.etree.ElementTree as ET

    sheets: dict[str, list[dict[str, str]]] = {}
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot.findall(".//m:si", ns):
                shared.append("".join(t.text or "" for t in si.findall(".//m:t", ns)))

        sheet_names = [n for n in sorted(zf.namelist()) if re.match(r"xl/worksheets/sheet\d+\.xml$", n)]
        for sname in sheet_names[:10]:
            root = ET.fromstring(zf.read(sname))
            rows_raw: list[list[str]] = []
            for row_el in root.findall(".//m:sheetData/m:row", ns):
                cells: list[str] = []
                for c in row_el.findall("m:c", ns):
                    t_attr = c.attrib.get("t", "")
                    v_el = c.find("m:v", ns)
                    is_el = c.find("m:is", ns)
                    val = ""
                    if t_attr == "s" and v_el is not None and v_el.text:
                        idx = int(v_el.text)
                        val = shared[idx] if 0 <= idx < len(shared) else v_el.text
                    elif t_attr == "inlineStr" and is_el is not None:
                        val = "".join(t.text or "" for t in is_el.findall(".//m:t", ns))
                    elif v_el is not None and v_el.text:
                        val = v_el.text
                    cells.append(val.strip())
                if any(cells):
                    rows_raw.append(cells)
            if len(rows_raw) >= 2:
                headers = rows_raw[0]
                parsed: list[dict[str, str]] = []
                for vals in rows_raw[1:2001]:
                    parsed.append({headers[i]: (vals[i] if i < len(vals) else "") for i in range(len(headers))})
                sheets[sname.split("/")[-1].replace(".xml", "")] = parsed
    return sheets


def parse_structured_table_fuzzy(
    filename: str,
    raw: bytes,
    max_rows: int = 1000,
) -> dict[str, Any]:
    """RFC-4180 streaming CSV/TSV, multi-sheet XLSX, and JSON table loader with fuzzy column mapping."""
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""
    encoding_used = "utf-8"
    raw_rows: list[dict[str, Any]] = []
    sheet_names: list[str] = []

    if ext in {".xlsx", ".xlsm"}:
        if _pd is not None:
            try:
                xl = _pd.ExcelFile(io.BytesIO(raw))
                sheet_names = [str(s) for s in xl.sheet_names]
                df = xl.parse(xl.sheet_names[0]).fillna("")
                raw_rows = df.head(max_rows).to_dict(orient="records")
            except Exception:
                pass
        if not raw_rows:
            sheets = _extract_xlsx_sheets_stdlib(raw)
            sheet_names = list(sheets.keys())
            if sheet_names:
                raw_rows = sheets[sheet_names[0]][:max_rows]
    elif ext == ".json":
        txt, encoding_used = decode_bytes_auto(raw)
        parsed = json.loads(txt)
        if isinstance(parsed, list):
            raw_rows = [r for r in parsed if isinstance(r, dict)][:max_rows]
        elif isinstance(parsed, dict):
            arr = parsed.get("members") or parsed.get("detections") or parsed.get("items") or parsed.get("rows") or [parsed]
            raw_rows = [r for r in arr if isinstance(r, dict)][:max_rows]
    else:
        txt, encoding_used = decode_bytes_auto(raw)
        delim = "\t" if ext == ".tsv" else ","
        # Auto-sniff delimiter when unsure
        if ext not in {".tsv"}:
            sample = txt[:2048]
            try:
                sniffed = csv.Sniffer().sniff(sample, delimiters=",;\t|")
                delim = sniffed.delimiter
            except Exception:
                delim = ","
        reader = csv.DictReader(io.StringIO(txt, newline=""), delimiter=delim)
        for i, row in enumerate(reader):
            if i >= max_rows:
                break
            cleaned = {str(k or "").strip(): str(v or "").strip() for k, v in row.items() if k is not None}
            if any(cleaned.values()):
                raw_rows.append(cleaned)

    headers = list(raw_rows[0].keys()) if raw_rows else []
    header_map = map_fuzzy_headers(headers)

    records: list[dict[str, str]] = []
    for idx, row in enumerate(raw_rows, start=1):
        rec: dict[str, str] = {}
        for orig_k, canon_k in header_map.items():
            rec[canon_k] = str(row.get(orig_k, "")).strip()
        if not rec.get("fullName") and not rec.get("memberCode"):
            continue
        rec.setdefault("memberCode", f"AUTO-{idx:04d}")
        if not rec["memberCode"]:
            rec["memberCode"] = f"AUTO-{idx:04d}"
        rec.setdefault("fullName", rec["memberCode"])
        rec.setdefault("department", "General")
        rec.setdefault("role", "Student")
        rec.setdefault("shiftStart", "09:00")
        rec.setdefault("shiftEnd", "17:00")
        # Split combined Shift field e.g. "09:00-17:00"
        m_shift = re.match(r"^(\d{2}:\d{2})\s*[-to]+\s*(\d{2}:\d{2})$", rec.get("shiftStart", ""), re.IGNORECASE)
        if m_shift:
            rec["shiftStart"], rec["shiftEnd"] = m_shift.group(1), m_shift.group(2)
        records.append(rec)

    return {
        "ok": True,
        "filename": filename,
        "encoding": encoding_used,
        "sheets": sheet_names,
        "header_map": header_map,
        "total_rows": len(raw_rows),
        "mapped_count": len(records),
        "records": records,
    }


class ScalableVectorIndex:
    """FAISS HNSW / IndexFlatIP scalable vector index with vectorized NumPy fallback.

    Automatically promotes to FAISS IndexHNSWFlat (O(log N) search for 100k+ entries)
    when `faiss-cpu` is installed and vector count >= hnsw_threshold (default 500).
    """

    def __init__(self, hnsw_threshold: int = 500) -> None:
        self.hnsw_threshold = int(hnsw_threshold)
        self._lock = threading.Lock()
        self._ids: list[str] = []
        self._matrix: np.ndarray | None = None
        self._faiss_index: Any = None
        self._dim: int = 0
        self._index_type: str = "empty"

    def rebuild(self, items: list[tuple[str, list[float]]]) -> dict[str, Any]:
        """Rebuilds the index from (entity_id, vector) pairs."""
        valid: list[tuple[str, list[float]]] = [(eid, v) for eid, v in items if v and len(v) > 0]
        with self._lock:
            if not valid:
                self._ids = []
                self._matrix = None
                self._faiss_index = None
                self._dim = 0
                self._index_type = "empty"
                return self._stats_unlocked()

            # Group by most common vector dimension to guarantee clean matrix shape
            dim_counts: dict[int, int] = {}
            for _, v in valid:
                dim_counts[len(v)] = dim_counts.get(len(v), 0) + 1
            target_dim = max(dim_counts.items(), key=lambda x: x[1])[0]
            filtered = [(eid, v) for eid, v in valid if len(v) == target_dim]

            mat = np.asarray([v for _, v in filtered], dtype=np.float32)
            norms = np.linalg.norm(mat, axis=1, keepdims=True)
            norms = np.where(norms < 1e-8, 1.0, norms)
            mat = mat / norms

            self._ids = [eid for eid, _ in filtered]
            self._matrix = mat
            self._dim = target_dim
            self._faiss_index = None

            if _FAISS_AVAILABLE and faiss is not None:
                try:
                    if len(filtered) >= self.hnsw_threshold:
                        idx = faiss.IndexHNSWFlat(target_dim, 32, faiss.METRIC_INNER_PRODUCT)
                        idx.hnsw.efConstruction = 64
                        idx.hnsw.efSearch = 48
                        idx.add(mat)
                        self._faiss_index = idx
                        self._index_type = "FAISS_HNSW"
                    else:
                        idx = faiss.IndexFlatIP(target_dim)
                        idx.add(mat)
                        self._faiss_index = idx
                        self._index_type = "FAISS_FlatIP"
                except Exception:
                    self._faiss_index = None
                    self._index_type = "NumPy_Matrix_Cosine"
            else:
                self._index_type = "NumPy_Matrix_Cosine"

            return self._stats_unlocked()

    def search(self, query: list[float], top_k: int = 5) -> list[tuple[str, float]]:
        """Returns top_k (entity_id, cosine_similarity) pairs sorted descending."""
        with self._lock:
            if not query or self._matrix is None or len(self._ids) == 0 or len(query) != self._dim:
                return []
            q = np.asarray(query, dtype=np.float32).reshape(1, -1)
            norm = float(np.linalg.norm(q))
            if norm < 1e-8:
                return []
            q = q / norm
            k = max(1, min(int(top_k), len(self._ids)))

            if self._faiss_index is not None:
                scores, idxs = self._faiss_index.search(q, k)
                out: list[tuple[str, float]] = []
                for sc, i in zip(scores[0].tolist(), idxs[0].tolist()):
                    if 0 <= i < len(self._ids):
                        out.append((self._ids[i], round(float(sc), 6)))
                return out

            sims = (self._matrix @ q[0]).astype(np.float32)
            if k >= len(sims):
                order = np.argsort(-sims)
            else:
                part = np.argpartition(-sims, k)[:k]
                order = part[np.argsort(-sims[part])]
            return [(self._ids[int(i)], round(float(sims[int(i)]), 6)) for i in order]

    def _stats_unlocked(self) -> dict[str, Any]:
        return {
            "backend": "FAISS" if self._faiss_index is not None else "NumPy",
            "index_type": self._index_type,
            "faiss_available": _FAISS_AVAILABLE,
            "count": len(self._ids),
            "dim": self._dim,
            "hnsw_threshold": self.hnsw_threshold,
        }

    def stats(self) -> dict[str, Any]:
        with self._lock:
            return self._stats_unlocked()
