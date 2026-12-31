"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  Pause,
  Play,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { buttonGhost, buttonPrimary } from "@/components/ui";

export type UploadTarget = "student" | "office" | "rules" | "people" | "training" | "media" | "generic";

const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const MAX_RETRIES = 3;

export interface UploadJobResult {
  id: string;
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  uploadedBytes: number;
  progressPct: number;
  status: "queued" | "uploading" | "paused" | "processing" | "done" | "error";
  summary?: string;
  error?: string;
  resumed?: boolean;
  uploadId?: string;
  file?: File;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ChunkedFileUploader({
  target,
  label = "",
  displayName = "",
  category = "custom",
  accept = "image/*,video/*,.zip,.csv,.xlsx,.xls,.pdf,.docx,.txt,.md,.json",
  allowFolder = true,
  title = "Upload Files or Folders (up to 2 GB · Resumable)",
  subtitle = "Supports images, videos, ZIP, folders, CSV, Excel (.xlsx/.xls), PDF, DOCX, TXT, JSON.",
  onComplete,
}: {
  target: UploadTarget;
  label?: string;
  displayName?: string;
  category?: string;
  accept?: string;
  allowFolder?: boolean;
  title?: string;
  subtitle?: string;
  onComplete?: (summary: { succeeded: number; failed: number; results: UploadJobResult[] }) => void;
}) {
  const [jobs, setJobs] = useState<UploadJobResult[]>([]);
  const [dragging, setDragging] = useState(false);
  const pausedRef = useRef<Set<string>>(new Set());
  const cancelledRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const patchJob = useCallback((id: string, patch: Partial<UploadJobResult>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }, []);

  const uploadSingleFile = useCallback(
    async (job: UploadJobResult): Promise<UploadJobResult> => {
      const file = job.file;
      if (!file) return { ...job, status: "error", error: "File handle missing." };

      if (file.size === 0) {
        const msg = `File "${file.name}" is empty (0 bytes).`;
        patchJob(job.id, { status: "error", error: msg });
        return { ...job, status: "error", error: msg };
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        const msg = `File "${file.name}" is ${formatSize(file.size)}, which exceeds the 2 GB limit.`;
        patchJob(job.id, { status: "error", error: msg });
        return { ...job, status: "error", error: msg };
      }

      patchJob(job.id, { status: "uploading", error: undefined });

      try {
        // 1) Init (or resume!) session
        const initRes = await fetch("/api/uploads/chunked", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "init",
            fileName: file.name,
            relativePath: job.relativePath,
            totalSize: file.size,
            chunkSize: CHUNK_SIZE,
            lastModified: file.lastModified,
            target,
            category,
            label,
            displayName,
          }),
        });
        const initData = (await initRes.json().catch(() => ({}))) as {
          ok?: boolean;
          uploadId?: string;
          chunkSize?: number;
          totalChunks?: number;
          uploadedChunks?: number[];
          resumed?: boolean;
          error?: string;
        };
        if (!initRes.ok || !initData.uploadId) {
          const msg = initData.error || `Server rejected upload init (HTTP ${initRes.status}).`;
          patchJob(job.id, { status: "error", error: msg });
          return { ...job, status: "error", error: msg };
        }

        const uploadId = initData.uploadId;
        const cSize = initData.chunkSize || CHUNK_SIZE;
        const totalChunks = initData.totalChunks || Math.ceil(file.size / cSize);
        const already = new Set<number>(initData.uploadedChunks || []);
        let sentBytes = 0;
        for (const idx of already) {
          const start = idx * cSize;
          sentBytes += Math.min(cSize, Math.max(0, file.size - start));
        }

        patchJob(job.id, {
          uploadId,
          resumed: Boolean(initData.resumed),
          uploadedBytes: sentBytes,
          progressPct: Math.min(99, Math.round((sentBytes / file.size) * 100)),
        });

        // 2) Upload missing chunks sequentially with automatic retries
        for (let i = 0; i < totalChunks; i += 1) {
          if (cancelledRef.current.has(job.id)) {
            await fetch("/api/uploads/chunked", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "abort", uploadId }),
            }).catch(() => undefined);
            const msg = "Upload cancelled by user.";
            patchJob(job.id, { status: "error", error: msg });
            return { ...job, status: "error", error: msg };
          }
          if (pausedRef.current.has(job.id)) {
            patchJob(job.id, { status: "paused" });
            return { ...job, status: "paused", uploadId, uploadedBytes: sentBytes };
          }
          if (already.has(i)) continue;

          const start = i * cSize;
          const end = Math.min(file.size, start + cSize);
          const slice = file.slice(start, end);

          let chunkOk = false;
          let lastErr = "";
          for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
            try {
              const putRes = await fetch(
                `/api/uploads/chunked?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${i}`,
                {
                  method: "PUT",
                  headers: { "Content-Type": "application/octet-stream" },
                  body: slice,
                },
              );
              const putData = (await putRes.json().catch(() => ({}))) as { ok?: boolean; error?: string };
              if (!putRes.ok || !putData.ok) {
                lastErr = putData.error || `Chunk ${i + 1}/${totalChunks} failed (HTTP ${putRes.status}).`;
                if (putRes.status >= 400 && putRes.status < 500) break;
              } else {
                chunkOk = true;
                break;
              }
            } catch (err) {
              lastErr = err instanceof Error ? err.message : `Network error on chunk ${i + 1}.`;
            }
            if (attempt < MAX_RETRIES) {
              await new Promise((r) => setTimeout(r, 500 * attempt));
            }
          }

          if (!chunkOk) {
            const msg = `Failed on chunk ${i + 1}/${totalChunks}: ${lastErr} (Click Retry to resume from here.)`;
            patchJob(job.id, { status: "error", error: msg, uploadId, uploadedBytes: sentBytes });
            return { ...job, status: "error", error: msg, uploadId };
          }

          sentBytes += end - start;
          patchJob(job.id, {
            uploadedBytes: sentBytes,
            progressPct: Math.min(99, Math.round((sentBytes / file.size) * 100)),
          });
        }

        // 3) Complete & post-process
        patchJob(job.id, { status: "processing", progressPct: 99 });
        const compRes = await fetch("/api/uploads/chunked", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "complete", uploadId }),
        });
        const compData = (await compRes.json().catch(() => ({}))) as {
          ok?: boolean;
          summary?: string;
          error?: string;
        };
        if (!compRes.ok || !compData.ok) {
          const msg = compData.error || `Post-upload processing failed (HTTP ${compRes.status}).`;
          patchJob(job.id, { status: "error", error: msg });
          return { ...job, status: "error", error: msg };
        }

        const doneSummary = compData.summary || `Uploaded ${file.name} (${formatSize(file.size)}).`;
        patchJob(job.id, { status: "done", progressPct: 100, uploadedBytes: file.size, summary: doneSummary });
        return { ...job, status: "done", progressPct: 100, summary: doneSummary };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unexpected upload error.";
        patchJob(job.id, { status: "error", error: msg });
        return { ...job, status: "error", error: msg };
      }
    },
    [category, displayName, label, patchJob, target],
  );

  const enqueueFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const newJobs: UploadJobResult[] = files.map((file, idx) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        return {
          id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          fileName: file.name,
          relativePath: rel,
          sizeBytes: file.size,
          uploadedBytes: 0,
          progressPct: 0,
          status: "queued",
          file,
        };
      });

      setJobs((prev) => [...newJobs, ...prev].slice(0, 100));

      const results: UploadJobResult[] = [];
      let succeeded = 0;
      let failed = 0;
      for (const job of newJobs) {
        const res = await uploadSingleFile(job);
        results.push(res);
        if (res.status === "done") succeeded += 1;
        else if (res.status === "error") failed += 1;
      }

      onComplete?.({ succeeded, failed, results });
    },
    [onComplete, uploadSingleFile],
  );

  const handlePause = (id: string) => {
    pausedRef.current.add(id);
  };

  const handleResume = (job: UploadJobResult) => {
    pausedRef.current.delete(job.id);
    cancelledRef.current.delete(job.id);
    void uploadSingleFile(job).then((res) => {
      if (res.status === "done") onComplete?.({ succeeded: 1, failed: 0, results: [res] });
    });
  };

  const handleCancel = (id: string) => {
    cancelledRef.current.add(id);
    pausedRef.current.delete(id);
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void enqueueFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
          dragging ? "border-cyan-500 bg-cyan-500/10" : "border-token surface-elevated"
        }`}
      >
        <Upload className="mx-auto h-6 w-6 text-cyan-500" aria-hidden="true" />
        <p className="mt-2 text-xs font-bold text-primary-token">{title}</p>
        <p className="mt-0.5 text-[11px] text-secondary-token">{subtitle}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => fileInputRef.current?.click()} className={buttonPrimary}>
            <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Select Files
          </button>
          {allowFolder && (
            <button type="button" onClick={() => folderInputRef.current?.click()} className={buttonGhost}>
              <FolderOpen className="h-3.5 w-3.5 text-cyan-500" aria-hidden="true" /> Select Folder
            </button>
          )}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={accept}
          onChange={(e) => {
            if (e.target.files) void enqueueFiles(e.target.files);
            e.target.value = "";
          }}
          className="hidden"
        />
        {allowFolder && (
          <input
            ref={folderInputRef}
            type="file"
            multiple
            // @ts-expect-error webkitdirectory is standard in Chromium/Firefox/Safari
            webkitdirectory=""
            directory=""
            onChange={(e) => {
              if (e.target.files) void enqueueFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />
        )}
      </div>

      {jobs.length > 0 && (
        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
          {jobs.map((job) => (
            <div key={job.id} className="rounded-lg border border-token surface-elevated p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-primary-token">
                    {job.relativePath || job.fileName}
                  </p>
                  <p className="font-mono text-[10px] text-muted-token">
                    {formatSize(job.uploadedBytes)} / {formatSize(job.sizeBytes)}
                    {job.resumed ? " · RESUMED" : ""}
                    {" · "}
                    {job.status.toUpperCase()}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {job.status === "uploading" && (
                    <button type="button" onClick={() => handlePause(job.id)} title="Pause" className={buttonGhost}>
                      <Pause className="h-3 w-3" />
                    </button>
                  )}
                  {(job.status === "paused" || job.status === "error") && job.file && (
                    <button type="button" onClick={() => handleResume(job)} title="Resume / Retry" className={buttonGhost}>
                      {job.status === "paused" ? <Play className="h-3 w-3" /> : <RefreshCw className="h-3 w-3" />}
                    </button>
                  )}
                  {(job.status === "uploading" || job.status === "paused") && (
                    <button type="button" onClick={() => handleCancel(job.id)} title="Cancel" className={buttonGhost}>
                      <X className="h-3 w-3 text-red-500" />
                    </button>
                  )}
                  {job.status === "done" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                  {job.status === "error" && <AlertCircle className="h-4 w-4 text-red-500" />}
                </div>
              </div>

              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-500/20">
                <div
                  className={`h-full transition-all duration-200 ${
                    job.status === "error"
                      ? "bg-red-500"
                      : job.status === "done"
                      ? "bg-emerald-500"
                      : job.status === "paused"
                      ? "bg-amber-500"
                      : "bg-cyan-500"
                  }`}
                  style={{ width: `${job.progressPct}%` }}
                />
              </div>

              {job.summary && (
                <p className="mt-1 text-[10.5px] text-emerald-600 dark:text-emerald-400">{job.summary}</p>
              )}
              {job.error && (
                <p className="mt-1 flex items-start gap-1 text-[10.5px] text-red-600 dark:text-red-400">
                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{job.error}</span>
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
