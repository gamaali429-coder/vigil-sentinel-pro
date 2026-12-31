#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Storage Lifecycle, SQLite Hot Backup & Disk-Quota Ring Buffer
==================================================================================
100% Free & Open-Source (stdlib `sqlite3.Connection.backup()`).
  * Creates zero-downtime hot SQLite backups with rolling retention (keeps latest 10)
  * Tracks locked CRITICAL/SHA-256 evidence files that can NEVER be auto-pruned
  * Enforces configurable max storage cap (default 50 GB) purging oldest unlocked files first
"""

from __future__ import annotations

import contextlib
import datetime
import os
import sqlite3
import threading
from pathlib import Path
from typing import Any


def _now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


class StorageLifecycleManager:
    """Manages SQLite hot backups, locked evidence records & disk-quota ring-buffer cleanup."""

    def __init__(self, workspace_dir: str | Path, max_quota_gb: float = 50.0, keep_backups: int = 10) -> None:
        self.workspace_dir = Path(workspace_dir).resolve()
        self.backups_dir = self.workspace_dir / "backups"
        self.db_path = self.workspace_dir / "universal_gallery.db"
        self.backups_dir.mkdir(parents=True, exist_ok=True)
        self.max_quota_bytes = int(max(0.5, float(max_quota_gb)) * 1024 * 1024 * 1024)
        self.keep_backups = max(2, int(keep_backups))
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
                CREATE TABLE IF NOT EXISTS locked_evidence (
                    filename TEXT PRIMARY KEY,
                    sha256 TEXT NOT NULL DEFAULT '',
                    reason TEXT NOT NULL DEFAULT 'CRITICAL evidence locked',
                    locked_at TEXT NOT NULL
                );
                """
            )

    def lock_evidence(self, filename: str, sha256: str = "", reason: str = "CRITICAL evidence locked") -> dict[str, Any]:
        safe = Path(filename).name
        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO locked_evidence (filename, sha256, reason, locked_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(filename) DO UPDATE SET sha256 = excluded.sha256, reason = excluded.reason
                """,
                (safe, sha256, reason[:200], _now_iso()),
            )
        return {"ok": True, "filename": safe, "locked": True}

    def list_locked_names(self) -> set[str]:
        with self._conn() as conn:
            rows = conn.execute("SELECT filename FROM locked_evidence").fetchall()
        return {str(r["filename"]) for r in rows}

    def create_hot_backup(self, source_db: str | Path | None = None) -> dict[str, Any]:
        src_path = Path(source_db or self.db_path).resolve()
        if not src_path.is_file():
            return {"ok": False, "error": f"Source database not found: {src_path}"}
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d_%H%M%S")
        dest_path = self.backups_dir / f"{src_path.stem}_{stamp}.db"
        with self._lock:
            src_conn = sqlite3.connect(str(src_path), timeout=15.0)
            dst_conn = sqlite3.connect(str(dest_path), timeout=15.0)
            try:
                src_conn.backup(dst_conn)
            finally:
                dst_conn.close()
                src_conn.close()

            # Rolling retention rotation
            baks = sorted(self.backups_dir.glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
            removed = 0
            for old in baks[self.keep_backups :]:
                with contextlib.suppress(OSError):
                    old.unlink()
                    removed += 1

        size_kb = round(dest_path.stat().st_size / 1024.0, 1) if dest_path.is_file() else 0.0
        return {
            "ok": True,
            "backup_file": dest_path.name,
            "size_kb": size_kb,
            "retained_backups": min(len(baks), self.keep_backups),
            "rotated_removed": removed,
        }

    def _managed_folders(self) -> list[Path]:
        return [
            self.workspace_dir / "audio_evidence",
            self.workspace_dir / "detection_crops",
            self.workspace_dir / "uploads",
        ]

    def get_storage_stats(self) -> dict[str, Any]:
        total_bytes = 0
        breakdown: dict[str, float] = {}
        for sub in self._managed_folders():
            b = 0
            if sub.is_dir():
                for f in sub.rglob("*"):
                    if f.is_file():
                        with contextlib.suppress(OSError):
                            b += f.stat().st_size
            breakdown[sub.name] = round(b / (1024.0 * 1024.0), 2)
            total_bytes += b
        baks = list(self.backups_dir.glob("*.db")) if self.backups_dir.is_dir() else []
        locked_cnt = len(self.list_locked_names())
        return {
            "ok": True,
            "total_mb": round(total_bytes / (1024.0 * 1024.0), 2),
            "quota_gb": round(self.max_quota_bytes / (1024.0**3), 2),
            "quota_used_pct": round((total_bytes / max(1, self.max_quota_bytes)) * 100.0, 2),
            "breakdown_mb": breakdown,
            "backup_count": len(baks),
            "locked_evidence_count": locked_cnt,
        }

    def enforce_disk_quota(self, force_dry_run: bool = False) -> dict[str, Any]:
        locked = self.list_locked_names()
        candidates: list[tuple[float, int, Path]] = []
        total_bytes = 0
        for sub in self._managed_folders():
            if not sub.is_dir():
                continue
            for f in sub.rglob("*"):
                if not f.is_file():
                    continue
                try:
                    st = f.stat()
                except OSError:
                    continue
                total_bytes += st.st_size
                if f.name not in locked:
                    candidates.append((st.st_mtime, st.st_size, f))

        if total_bytes <= self.max_quota_bytes:
            return {
                "ok": True,
                "pruned_count": 0,
                "freed_mb": 0.0,
                "over_quota": False,
                "total_mb": round(total_bytes / (1024.0 * 1024.0), 2),
                "locked_protected": len(locked),
            }

        candidates.sort(key=lambda x: x[0])  # oldest first
        freed = 0
        pruned = 0
        for _mt, sz, path in candidates:
            if total_bytes - freed <= int(self.max_quota_bytes * 0.9):
                break
            if not force_dry_run:
                try:
                    path.unlink()
                except OSError:
                    continue
            freed += sz
            pruned += 1

        return {
            "ok": True,
            "pruned_count": pruned,
            "freed_mb": round(freed / (1024.0 * 1024.0), 2),
            "over_quota": True,
            "dry_run": force_dry_run,
            "locked_protected": len(locked),
        }
