#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
End-to-End Verification Suite — Omni-Acoustic Global Sound & Audio-Visual Fusion
================================================================================
Tests live Next.js (http://localhost:3000) & Python Bridge (http://127.0.0.1:8001):
  1. GET /api/universal/sound-categories -> 8 domains loaded
  2. POST /api/universal/sound/vocabulary -> adds zero-shot CLAP prompt
  3. POST /api/sound-events with overlapping multi-tone WAV (siren + hiss + gunshot)
     -> verifies polyphonic detection + .wav evidence file saved
  4. POST /api/voiceprints & GET /api/voiceprints -> enrolls voiceprint for 79209
  5. POST /api/audio-sources & GET /api/audio-sources -> registers & lists source
  6. GET /api/flags -> verifies all 8 new acoustic toggles exist (>= 63 total)
  7. GET /api/predictions -> acousticForecast present
  8. GET /api/reports/executive?format=pdf -> %PDF- intact
  9. Zero regression: gallery >= 8 & ensemble == 21 models
"""

from __future__ import annotations

import base64
import http.cookiejar
import io
import json
import os
import urllib.request
import wave

import numpy as np

NEXT_BASE = "http://localhost:3000"
BRIDGE_BASE = "http://127.0.0.1:8001"


def make_wav_b64(samples: np.ndarray, sr: int = 16000) -> str:
    pcm = np.clip(samples * 32767.0, -32768, 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return "data:audio/wav;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def main() -> None:
    with urllib.request.urlopen(f"{BRIDGE_BASE}/health", timeout=10) as r:
        h = json.loads(r.read().decode())
        assert r.status == 200 and h.get("loaded") is True
        print("BRIDGE_HEALTH:", r.status, "loaded=", h.get("loaded"), "model=", h.get("model"))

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

    def post_json(url: str, payload: dict):
        rq = urllib.request.Request(
            url,
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with op.open(rq, timeout=45) as r:
            return r.status, json.loads(r.read().decode())

    # 1. Sound categories (8 domains)
    st, cats = get_json(f"{NEXT_BASE}/api/universal/sound-categories")
    domains = list((cats.get("domains") or {}).keys())
    assert st == 200 and len(domains) == 8, f"Expected 8 domains, got {domains}"
    print("SOUND_CATEGORIES:", st, "domains=", len(domains))

    # 2. Custom CLAP zero-shot vocabulary
    st, voc = post_json(f"{NEXT_BASE}/api/universal/sound/vocabulary", {"add_prompt": "propane tank hissing"})
    assert st == 200 and "propane tank hissing" in (voc.get("active_clap_prompts") or [])
    print("CLAP_VOCAB:", st, "count=", voc.get("count"))

    # 3. Overlapping polyphonic WAV detection + evidence file
    sr = 16000
    t = np.linspace(0, 1.0, sr, endpoint=False, dtype=np.float32)
    rng = np.random.default_rng(7)
    siren = 0.25 * np.sin(2 * np.pi * 1400.0 * t)
    hiss = np.diff(0.22 * rng.normal(0.0, 1.0, size=sr).astype(np.float32), prepend=0.0)
    mix = np.clip(siren + hiss, -0.95, 0.95)
    mix[4000] = 0.99
    st, ev_res = post_json(f"{NEXT_BASE}/api/sound-events", {
        "audioBase64": make_wav_b64(mix, sr),
        "sourceId": "verify_mic",
        "zoneName": "Main Lab",
    })
    events_found = (ev_res.get("analysis") or {}).get("events") or []
    ev_file = (ev_res.get("analysis") or {}).get("evidence_audio_file", "")
    assert st in (200, 201) and len(events_found) >= 2 and ev_file.endswith(".wav"), f"Unexpected sound-events: {ev_res}"
    print("SOUND_EVENTS_POLYPHONIC:", st, "events=", [e["label"] for e in events_found], "evidence=", ev_file)

    # 4. Voiceprint enrollment linked to 79209
    spk_wave = (0.3 * np.sin(2 * np.pi * 190.0 * t) + 0.15 * np.sin(2 * np.pi * 570.0 * t)).astype(np.float32)
    st, vp = post_json(f"{NEXT_BASE}/api/voiceprints", {
        "memberCode": "79209",
        "fullName": "Muhammad Abdullah Ali",
        "department": "CS",
        "role": "Student",
        "samplesBase64": [make_wav_b64(spk_wave, sr)],
    })
    assert st in (200, 201) and vp.get("ok") is True
    st_vl, vlist = get_json(f"{NEXT_BASE}/api/voiceprints")
    assert st_vl == 200 and any(v["memberCode"] == "79209" for v in (vlist.get("voiceprints") or []))
    print("VOICEPRINTS:", st_vl, "count=", len(vlist.get("voiceprints") or []))

    # 5. Audio Source Manager CRUD
    st, src_res = post_json(f"{NEXT_BASE}/api/audio-sources", {
        "sourceId": "verify_usb_1",
        "name": "Lab Acoustic Sensor 1",
        "type": "usb_mic",
        "zoneName": "Main Lab",
        "enabled": True,
    })
    assert st in (200, 201) and src_res.get("ok") is True
    st_sl, slist = get_json(f"{NEXT_BASE}/api/audio-sources")
    assert st_sl == 200 and any(s["sourceId"] == "verify_usb_1" for s in (slist.get("sources") or []))
    print("AUDIO_SOURCES:", st_sl, "count=", len(slist.get("sources") or []))

    # 6. Feature flags (8 new toggles -> >= 63 total)
    st, fl = get_json(f"{NEXT_BASE}/api/flags")
    fmap = fl.get("map") or {}
    required = [
        "sound_engine_active", "sound_open_vocab_clap", "sound_neural_denoise_speech",
        "sound_whisper_emergency_asr", "sound_voiceprint_biometrics", "sound_industrial_anomaly_ml",
        "sound_audio_visual_fusion", "sound_cyber_antispoof_guard",
    ]
    missing = [k for k in required if k not in fmap]
    assert st == 200 and not missing and len(fmap) >= 63, f"Flags check failed: missing={missing} total={len(fmap)}"
    print("FEATURE_FLAGS:", st, "total=", len(fmap), "new_8_present=True")

    # 7. 10x Predictions includes acousticForecast
    st, pred = get_json(f"{NEXT_BASE}/api/predictions")
    assert st == 200 and "acousticForecast" in pred
    print("PREDICTIONS_ACOUSTIC:", st, pred.get("acousticForecast"))

    # 8. Executive PDF intact
    with op.open(f"{NEXT_BASE}/api/reports/executive?format=pdf", timeout=30) as r:
        pdf = r.read()
        assert r.status == 200 and pdf[:5] == b"%PDF-"
        print("EXEC_PDF:", r.status, "bytes=", len(pdf))

    # 9. Zero regression: Gallery & Ensemble
    st_g, g = get_json(f"{NEXT_BASE}/api/universal/gallery")
    assert st_g == 200 and g.get("count", 0) >= 8
    st_e, ens = get_json(f"{NEXT_BASE}/api/universal/ensemble/status")
    assert st_e == 200 and len(ens.get("catalog", {})) >= 21
    print("REGRESSION_OK: gallery=", g.get("count"), "ensemble_models=", len(ens.get("catalog", {})))
    print("ALL OMNI-ACOUSTIC VERIFICATION CHECKS PASSED!")


if __name__ == "__main__":
    main()
