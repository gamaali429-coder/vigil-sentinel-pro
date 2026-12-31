#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Unsupervised Industrial Acoustic Anomaly Detector
& Audio Anti-Spoofing / Cyber Tamper Guard
======================================================================
100% Free & Open-Source (NumPy + SQLite WAL + stdlib).
  * Extracts 64-D spectral/temporal/crest embeddings per audio window
  * Learns rolling per-zone operating baselines (mean + diagonal variance)
  * Flags bearing squeals, knocking, hums, or leaks hours/days before failure
  * Detects mic cutting, white-noise jamming, ultrasonic jammers (>17 kHz),
    and speaker-playback / synthetic voice-clone brickwall artifacts
"""

from __future__ import annotations

import contextlib
import datetime
import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

import numpy as np


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def extract_64d_audio_embedding(audio: np.ndarray, sample_rate: int = 16000) -> np.ndarray:
    """Deterministic 64-D log-Mel-like spectral + temporal modulation + crest embedding."""
    sig = np.asarray(audio, dtype=np.float32).flatten()
    if sig.size < 64:
        return np.zeros(64, dtype=np.float32)

    # Frame energy & crest
    rms = float(np.sqrt(np.mean(sig * sig) + 1e-12))
    peak = float(np.max(np.abs(sig)) + 1e-12)
    crest = float(20.0 * np.log10(peak / rms))
    zcr = float(np.mean(np.abs(np.diff(np.sign(sig))) > 0))

    # Windowed FFT magnitude
    n_fft = min(2048, max(256, 1 << (int(np.ceil(np.log2(min(2048, sig.size)))))))
    seg = sig[:n_fft] if sig.size >= n_fft else np.pad(sig, (0, n_fft - sig.size))
    win = np.hanning(n_fft).astype(np.float32)
    mag = np.abs(np.fft.rfft(seg * win)).astype(np.float32)
    log_mag = np.log1p(mag * 10.0)

    # 56 log-spaced spectral bins
    bins = np.array_split(log_mag, 56)
    spec_vec = np.asarray([float(np.mean(b)) if b.size else 0.0 for b in bins], dtype=np.float32)

    # 4 temporal energy slices + 4 global statistics = 64 dims
    quarters = np.array_split(sig, 4)
    q_rms = np.asarray([float(np.sqrt(np.mean(q * q) + 1e-12)) for q in quarters], dtype=np.float32)
    stats = np.asarray([rms, peak, crest / 30.0, zcr], dtype=np.float32)

    full = np.concatenate([spec_vec, q_rms, stats]).astype(np.float32)
    norm = float(np.linalg.norm(full))
    return (full / norm) if norm > 1e-8 else full


class AcousticAnomalyDetector:
    """Unsupervised per-zone industrial & mechanical sound anomaly detector (SQLite WAL)."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path).resolve()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._baselines: dict[str, dict[str, Any]] = {}
        self._init_db()
        self._load_all()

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
                CREATE TABLE IF NOT EXISTS acoustic_baselines (
                    zone_name TEXT PRIMARY KEY,
                    sample_count INTEGER NOT NULL DEFAULT 0,
                    mean_json TEXT NOT NULL,
                    m2_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )

    def _load_all(self) -> None:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM acoustic_baselines").fetchall()
        with self._lock:
            for r in rows:
                try:
                    self._baselines[str(r["zone_name"])] = {
                        "count": int(r["sample_count"]),
                        "mean": np.asarray(json.loads(r["mean_json"]), dtype=np.float32),
                        "m2": np.asarray(json.loads(r["m2_json"]), dtype=np.float32),
                    }
                except Exception:
                    continue

    def _persist(self, zone_name: str, count: int, mean: np.ndarray, m2: np.ndarray) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO acoustic_baselines (zone_name, sample_count, mean_json, m2_json, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(zone_name) DO UPDATE SET
                    sample_count = excluded.sample_count,
                    mean_json = excluded.mean_json,
                    m2_json = excluded.m2_json,
                    updated_at = excluded.updated_at
                """,
                (zone_name, int(count), json.dumps([round(float(x), 6) for x in mean]), json.dumps([round(float(x), 6) for x in m2]), _now_iso()),
            )

    def score_frame(
        self,
        zone_name: str,
        audio: np.ndarray,
        sample_rate: int = 16000,
        threshold: float = 0.58,
        update_baseline: bool = True,
    ) -> dict[str, Any]:
        """Scores an audio window against the learned zone baseline (Welford online stats)."""
        sig = np.asarray(audio, dtype=np.float32).flatten()
        if sig.size < 128:
            return {"is_anomaly": False, "anomaly_score": 0.0, "dominant_hz": 0.0, "samples": 0, "recommended_action": "Normal"}

        emb = extract_64d_audio_embedding(sig, sample_rate)
        # Dominant frequency for maintenance diagnosis
        n_fft = min(4096, max(256, 1 << (int(np.ceil(np.log2(min(4096, sig.size)))))))
        mag = np.abs(np.fft.rfft(sig[:n_fft] if sig.size >= n_fft else np.pad(sig, (0, n_fft - sig.size))))
        dom_idx = int(np.argmax(mag[1:])) + 1 if mag.size > 2 else 0
        dominant_hz = round(float(dom_idx * sample_rate / max(1, n_fft)), 1)

        key = (zone_name or "default_zone").strip().lower()
        with self._lock:
            st = self._baselines.get(key)
            if st is None:
                st = {"count": 1, "mean": emb.copy(), "m2": np.zeros(64, dtype=np.float32)}
                self._baselines[key] = st
                self._persist(key, st["count"], st["mean"], st["m2"])
                return {
                    "is_anomaly": False,
                    "anomaly_score": 0.0,
                    "cosine_distance": 0.0,
                    "dominant_hz": dominant_hz,
                    "samples": 1,
                    "recommended_action": "Learning baseline operating noise",
                }

            count = int(st["count"])
            mean = st["mean"]
            m2 = st["m2"]

            # Cosine distance against centroid
            denom = float(np.linalg.norm(mean) * np.linalg.norm(emb))
            cos_sim = float(np.dot(mean, emb) / denom) if denom > 1e-8 else 1.0
            cos_dist = float(np.clip(1.0 - cos_sim, 0.0, 1.0))

            # Diagonal Mahalanobis distance (stabilized)
            var = (m2 / max(1, count - 1)) + 1e-3 if count >= 3 else np.full(64, 0.02, dtype=np.float32)
            z = np.abs(emb - mean) / np.sqrt(var)
            maha_norm = float(np.clip(np.mean(z) / 6.0, 0.0, 1.0))

            anomaly_score = round(float(np.clip(0.65 * cos_dist * 2.2 + 0.35 * maha_norm, 0.0, 1.0)), 4)
            is_anomaly = count >= 3 and anomaly_score >= threshold

            # Only adapt baseline on non-anomalous normal windows (or early warm-up)
            if update_baseline and (not is_anomaly or count < 3):
                new_count = count + 1
                delta = emb - mean
                new_mean = mean + delta / new_count
                delta2 = emb - new_mean
                new_m2 = m2 + delta * delta2
                st["count"] = new_count
                st["mean"] = new_mean.astype(np.float32)
                st["m2"] = new_m2.astype(np.float32)
                if new_count <= 10 or new_count % 5 == 0:
                    self._persist(key, new_count, st["mean"], st["m2"])

        action = "Maintain normal monitoring."
        if is_anomaly:
            if dominant_hz >= 2800:
                action = f"High-frequency anomaly ({dominant_hz} Hz) — inspect bearings, fans, or pressure valve leaks."
            elif dominant_hz <= 250:
                action = f"Low-frequency rumble ({dominant_hz} Hz) — inspect motor mounts, compressors, or knocking."
            else:
                action = f"Acoustic drift ({dominant_hz} Hz) — schedule predictive maintenance check."

        return {
            "is_anomaly": is_anomaly,
            "anomaly_score": anomaly_score,
            "cosine_distance": round(cos_dist, 4),
            "dominant_hz": dominant_hz,
            "samples": int(st["count"]),
            "recommended_action": action,
        }


def detect_audio_tamper_and_spoof(audio: np.ndarray, sample_rate: int = 16000) -> dict[str, Any]:
    """Audio Anti-Spoofing & Acoustic Cyber Tamper Guard (routed to Cyber Shield).

    Checks:
      1. Dead microphone / cable cut (near-zero variance across active capture)
      2. Broadband white-noise jamming (high energy + spectral flatness > 0.85)
      3. Ultrasonic jammer spike (>17 kHz energy ratio when sample_rate >= 38 kHz)
      4. Replay / speaker playback / synthetic voice-clone brickwall HF cutoff
    """
    sig = np.asarray(audio, dtype=np.float32).flatten()
    if sig.size < 128:
        return {"tampered": False, "spoof_suspected": False, "reason": "", "severity": "INFO", "checks": {}}

    std = float(np.std(sig))
    rms = float(np.sqrt(np.mean(sig * sig) + 1e-12))

    # FFT spectrum
    n_fft = min(4096, max(256, 1 << (int(np.ceil(np.log2(min(4096, sig.size)))))))
    seg = sig[:n_fft] if sig.size >= n_fft else np.pad(sig, (0, n_fft - sig.size))
    power = np.abs(np.fft.rfft(seg * np.hanning(n_fft))) ** 2 + 1e-12
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / max(1, sample_rate))

    geo_mean = float(np.exp(np.mean(np.log(power))))
    arith_mean = float(np.mean(power))
    flatness = geo_mean / max(1e-12, arith_mean)

    ultra_ratio = 0.0
    if sample_rate >= 38000:
        ultra_mask = freqs >= 17000.0
        if np.any(ultra_mask):
            ultra_ratio = float(np.sum(power[ultra_mask]) / max(1e-12, np.sum(power)))

    # Brickwall codec / speaker-replay check: sharp absence of >6 kHz during loud signal
    hf_ratio = 0.0
    if sample_rate >= 16000:
        hf_mask = freqs >= 6000.0
        if np.any(hf_mask):
            hf_ratio = float(np.sum(power[hf_mask]) / max(1e-12, np.sum(power)))

    tampered = False
    spoof_suspected = False
    reason = ""
    severity = "INFO"

    if std < 1e-5:
        tampered = True
        reason = "microphone_muted_or_cut"
        severity = "CRITICAL"
    elif rms >= 0.08 and flatness >= 0.85:
        tampered = True
        reason = "white_noise_jamming"
        severity = "CRITICAL"
    elif ultra_ratio >= 0.25:
        tampered = True
        reason = "ultrasonic_jammer_spike"
        severity = "CRITICAL"
    elif rms >= 0.04 and hf_ratio < 0.0004 and flatness < 0.02:
        spoof_suspected = True
        reason = "speaker_replay_or_synthetic_cutoff"
        severity = "HIGH"

    return {
        "tampered": tampered,
        "spoof_suspected": spoof_suspected,
        "reason": reason,
        "severity": severity,
        "checks": {
            "rms": round(rms, 5),
            "std": round(std, 6),
            "spectral_flatness": round(flatness, 4),
            "ultrasonic_ratio": round(ultra_ratio, 4),
            "hf_ratio": round(hf_ratio, 5),
        },
    }
