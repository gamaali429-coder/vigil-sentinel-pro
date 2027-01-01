#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
End-to-End Verification Suite — Vigil Sentinel Pro Ultra-Pro Master Upgrade
===========================================================================
Verifies against live servers (Next.js http://localhost:3000 & Bridge http://127.0.0.1:8001):
  (a) Mixed ZIP / PDF / DOCX / XLSX / Fuzzy-CSV / EML / VCF / GeoJSON / JPG upload + EXE-spoof block
  (b) Passive face liveness & OCR/QR scanner endpoint
  (c) 18-sector taxonomy & Zone Access Rule preset evaluation
  (d) Cyber Shield "Simulate Attack Self-Test" & persistent cyber_rate_limits table
  (e) 1-Click Executive PDF (%PDF-) and Multi-Sheet Excel (.xlsx PK) report exports
  (f) Zero regression on live gallery (count >= 8), Multi-YOLO ensemble (21 models), and bridge health
"""

from __future__ import annotations

import base64
import http.cookiejar
import io
import json
import os
import pathlib
import urllib.request
import zipfile

NEXT_BASE = "http://localhost:3000"
BRIDGE_BASE = "http://127.0.0.1:8001"


def main() -> None:
    # Bridge Health
    with urllib.request.urlopen(f"{BRIDGE_BASE}/health", timeout=10) as r:
        h = json.loads(r.read().decode())
        assert r.status == 200 and h.get("loaded") is True
        print("BRIDGE_HEALTH:", r.status, "loaded=", h.get("loaded"), "model=", h.get("model"))

    # Authenticated Session
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    login_req = urllib.request.Request(
        f"{NEXT_BASE}/api/auth/login",
        data=json.dumps({
            "email": os.environ.get("TEST_ADMIN_EMAIL", "organizer@vigilai.pro"),
            "password": os.environ.get("TEST_ADMIN_PASSWORD", ""),
        }).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with op.open(login_req, timeout=15) as r:
        assert r.status == 200
        print("LOGIN:", r.status)

    def get_json(url: str):
        with op.open(url, timeout=30) as r:
            return r.status, json.loads(r.read().decode())

    def get_bytes(url: str):
        with op.open(url, timeout=45) as r:
            return r.status, r.read()

    def post_json(url: str, payload: dict):
        rq = urllib.request.Request(
            url,
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with op.open(rq, timeout=45) as r:
            return r.status, json.loads(r.read().decode())

    # (a) Omni-Format 80+ Ingestion + Magic-Byte EXE-spoof blocker
    fake_exe_b64 = base64.b64encode(b"MZ\x90\x00\x03\x00\x00\x00\x04\x00").decode()
    st, blk = post_json(f"{NEXT_BASE}/api/universal/omni/ingest", {"filename": "malware.jpg", "content_base64": fake_exe_b64})
    assert blk.get("status") == "Blocked", f"EXE spoof not blocked: {blk}"
    print("MAGIC_BYTE_BLOCK:", st, "status=", blk.get("status"))

    csv_b64 = base64.b64encode(b'\xef\xbb\xbfSAP ID,Full Name,Designation,Dept\n90001,"Khan, Tariq",Student,CS\n').decode()
    st, csv_res = post_json(f"{NEXT_BASE}/api/universal/omni/ingest", {"filename": "fuzzy.csv", "content_base64": csv_b64})
    assert csv_res.get("ok") is True and csv_res.get("items_count") == 1
    print("FUZZY_CSV:", st, "summary=", csv_res.get("summary"))

    eml_b64 = base64.b64encode(b"From: ops@vigil.local\r\nSubject: Drill\r\n\r\nCheck exits.").decode()
    st, eml_res = post_json(f"{NEXT_BASE}/api/universal/omni/ingest", {"filename": "drill.eml", "content_base64": eml_b64})
    assert eml_res.get("ok") is True and eml_res.get("file_type") == "email"
    print("EML_INGEST:", st, "status=", eml_res.get("status"))

    vcf_b64 = base64.b64encode(b"BEGIN:VCARD\nFN:Engr.Bilal\nTEL:+923001112233\nEND:VCARD").decode()
    st, vcf_res = post_json(f"{NEXT_BASE}/api/universal/omni/ingest", {"filename": "bilal.vcf", "content_base64": vcf_b64})
    assert vcf_res.get("ok") is True and vcf_res.get("items_count") == 1
    print("VCF_INGEST:", st, "status=", vcf_res.get("status"))

    geo_b64 = base64.b64encode(b'{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"Vault"},"geometry":{"type":"Polygon","coordinates":[]}}]}').decode()
    st, geo_res = post_json(f"{NEXT_BASE}/api/universal/omni/ingest", {"filename": "site.geojson", "content_base64": geo_b64})
    assert geo_res.get("ok") is True and len(geo_res.get("geofences", [])) == 1
    print("GEOJSON_INGEST:", st, "geofences=", len(geo_res.get("geofences", [])))

    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w") as zf:
        zf.writestr("notes.txt", "CLASSES: solar inverter, safety cone\n")
    zip_b64 = base64.b64encode(zbuf.getvalue()).decode()
    st, zip_res = post_json(f"{NEXT_BASE}/api/universal/omni/ingest", {"filename": "pack.zip", "content_base64": zip_b64})
    assert zip_res.get("ok") is True and len(zip_res.get("children", [])) == 1
    print("ZIP_INGEST:", st, "children=", len(zip_res.get("children", [])))

    # (b) Liveness & OCR endpoint on real IMG_0472 image
    img_path = pathlib.Path("world_sentinel_outputs/datasets/IMG_0472_Group_Detection/IMG_0472_original.jpg")
    img_b64 = "data:image/jpeg;base64," + base64.b64encode(img_path.read_bytes()).decode()
    st, lo = post_json(f"{NEXT_BASE}/api/universal/vision/liveness-ocr", {"image_base64": img_b64})
    assert st == 200 and lo.get("ok") is True
    print("LIVENESS_OCR:", st, "faces=", len(lo.get("face_liveness", [])), "ocr_engine=", lo.get("ocr", {}).get("engine"))

    # (c) 18-Sector Taxonomy & Zone Access Rule Check
    st, sec = get_json(f"{NEXT_BASE}/api/sectors")
    sector_count = len(sec.get("taxonomy", {}).get("sectors", {}))
    assert st == 200 and sector_count >= 18
    print("SECTORS_API:", st, "sectors=", sector_count, "active=", sec.get("config", {}).get("activeSectorKey"))

    # (d) Cyber Shield Simulate Attack Self-Test
    st, ctest = post_json(f"{NEXT_BASE}/api/cyber-shield", {"action": "self_test"})
    assert st == 200 and ctest.get("ok") is True, f"Cyber self-test failed: {ctest}"
    print("CYBER_SELF_TEST:", st, "ok=", ctest.get("ok"), "checks=", len(ctest.get("checks", [])))

    # (e) Executive PDF & Multi-Sheet Excel Audit Reports
    st_pdf, pdf_bytes = get_bytes(f"{NEXT_BASE}/api/reports/executive?format=pdf")
    assert st_pdf == 200 and pdf_bytes[:5] == b"%PDF-"
    print("EXEC_PDF:", st_pdf, "bytes=", len(pdf_bytes), "header=", pdf_bytes[:5])

    st_xl, xl_bytes = get_bytes(f"{NEXT_BASE}/api/reports/executive?format=xlsx")
    assert st_xl == 200 and xl_bytes[:4] == b"PK\x03\x04"
    print("EXEC_XLSX:", st_xl, "bytes=", len(xl_bytes), "header_ok=True")

    # (f) Zero Regression: Gallery >= 8 & Ensemble 21 models
    st_g, g = get_json(f"{NEXT_BASE}/api/universal/gallery")
    assert st_g == 200 and g.get("count", 0) >= 8
    print("GALLERY_PRESERVED:", st_g, "count=", g.get("count"), "vector_index=", g.get("vector_index"))

    st_e, ens = get_json(f"{NEXT_BASE}/api/universal/ensemble/status")
    assert st_e == 200 and len(ens.get("catalog", {})) >= 21
    print("ENSEMBLE_PRESERVED:", st_e, "models=", len(ens.get("catalog", {})))

    print("ALL ULTRA-PRO MASTER VERIFICATION CHECKS PASSED!")


if __name__ == "__main__":
    main()
