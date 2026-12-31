#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Live Hardware Telemetry (`psutil` + `pynvml`) & Rotating JSONL Logger
==========================================================================================
100% Free & Open-Source. Reports real-time CPU %, RAM %, Disk %, GPU model/VRAM/Temp/Util
(graceful CPU-only fallback), active thread count, and uptime.
"""

from __future__ import annotations

import datetime
import json
import os
import threading
import time
from pathlib import Path
from typing import Any

try:
    import psutil  # type: ignore
except Exception:
    psutil = None

try:
    import pynvml  # type: ignore
except Exception:
    pynvml = None

_START_TIME = time.time()


def collect_hardware_telemetry(workspace_dir: str | Path | None = None) -> dict[str, Any]:
    cpu_pct = 0.0
    ram_used_gb = 0.0
    ram_total_gb = 0.0
    ram_pct = 0.0
    disk_used_gb = 0.0
    disk_total_gb = 0.0
    disk_pct = 0.0

    if psutil is not None:
        try:
            cpu_pct = float(psutil.cpu_percent(interval=None))
            vm = psutil.virtual_memory()
            ram_used_gb = round(vm.used / (1024.0**3), 2)
            ram_total_gb = round(vm.total / (1024.0**3), 2)
            ram_pct = float(vm.percent)
            target = str(workspace_dir or os.getcwd())
            du = psutil.disk_usage(target)
            disk_used_gb = round(du.used / (1024.0**3), 2)
            disk_total_gb = round(du.total / (1024.0**3), 2)
            disk_pct = float(du.percent)
        except Exception:
            pass

    gpu: dict[str, Any] = {"available": False, "name": "CPU Only", "vram_used_mb": 0, "vram_total_mb": 0, "temp_c": None, "util_pct": 0}
    if pynvml is not None:
        try:
            pynvml.nvmlInit()
            if pynvml.nvmlDeviceGetCount() > 0:
                h = pynvml.nvmlDeviceGetHandleByIndex(0)
                name = pynvml.nvmlDeviceGetName(h)
                mem = pynvml.nvmlDeviceGetMemoryInfo(h)
                util = pynvml.nvmlDeviceGetUtilizationRates(h)
                temp = pynvml.nvmlDeviceGetTemperature(h, pynvml.NVML_TEMPERATURE_GPU)
                gpu = {
                    "available": True,
                    "name": name.decode("utf-8", errors="ignore") if isinstance(name, bytes) else str(name),
                    "vram_used_mb": round(mem.used / (1024.0**2), 1),
                    "vram_total_mb": round(mem.total / (1024.0**2), 1),
                    "temp_c": int(temp),
                    "util_pct": int(util.gpu),
                }
        except Exception:
            pass

    return {
        "ok": True,
        "cpu_pct": round(cpu_pct, 1),
        "ram_used_gb": ram_used_gb,
        "ram_total_gb": ram_total_gb,
        "ram_pct": round(ram_pct, 1),
        "disk_used_gb": disk_used_gb,
        "disk_total_gb": disk_total_gb,
        "disk_pct": round(disk_pct, 1),
        "gpu": gpu,
        "active_threads": threading.active_count(),
        "uptime_sec": int(time.time() - _START_TIME),
    }


class StructuredJsonLogger:
    """Thread-safe rotating JSONL logger (max 5 MB x 3 backups)."""

    def __init__(self, log_path: str | Path, max_bytes: int = 5 * 1024 * 1024, backups: int = 3) -> None:
        self.log_path = Path(log_path).resolve()
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        self.max_bytes = max_bytes
        self.backups = backups
        self._lock = threading.Lock()

    def _rotate_if_needed(self) -> None:
        if not self.log_path.is_file():
            return
        if self.log_path.stat().st_size < self.max_bytes:
            return
        for i in range(self.backups - 1, 0, -1):
            src = self.log_path.with_suffix(f".jsonl.{i}")
            dst = self.log_path.with_suffix(f".jsonl.{i + 1}")
            if src.is_file():
                src.replace(dst)
        self.log_path.replace(self.log_path.with_suffix(".jsonl.1"))

    def emit(self, level: str, event: str, **fields: Any) -> None:
        record = {
            "ts": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "level": level.upper(),
            "event": event,
            **fields,
        }
        line = json.dumps(record, ensure_ascii=False) + "\n"
        with self._lock:
            try:
                self._rotate_if_needed()
                with self.log_path.open("a", encoding="utf-8") as fh:
                    fh.write(line)
            except Exception:
                pass
