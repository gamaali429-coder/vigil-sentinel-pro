/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import crypto from "crypto";

/**
 * Asynchronous background worker queue for Vigil Sentinel Pro.
 *
 * Ensures video frame ingestion, attendance/inventory DB writes, embedding
 * generation, and Gemini semantic alerts execute non-blockingly so high-speed
 * video streaming and the Admin UI never stall.
 */

export type QueueJobKind =
  | "frame_ingest"
  | "embedding_enroll"
  | "dataset_approve"
  | "semantic_alert"
  | "yolo_sync";

export interface QueueJobMeta {
  id: string;
  kind: QueueJobKind;
  status: "queued" | "running" | "completed" | "failed";
  enqueuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
}

interface InternalJob extends QueueJobMeta {
  run: () => Promise<void>;
}

const MAX_CONCURRENCY = 4;
const MAX_PENDING = 250;
const MAX_HISTORY = 40;

class AsyncVisionQueue {
  private pending: InternalJob[] = [];
  private activeCount = 0;
  private completedCount = 0;
  private failedCount = 0;
  private droppedCount = 0;
  private recent: QueueJobMeta[] = [];

  enqueue(kind: QueueJobKind, run: () => Promise<void>): { jobId: string; accepted: boolean; queueDepth: number } {
    if (this.pending.length >= MAX_PENDING) {
      this.droppedCount += 1;
      return {
        jobId: "dropped",
        accepted: false,
        queueDepth: this.pending.length,
      };
    }

    const job: InternalJob = {
      id: `job_${crypto.randomBytes(6).toString("hex")}`,
      kind,
      status: "queued",
      enqueuedAt: Date.now(),
      run,
    };

    this.pending.push(job);
    this.recordHistory(job);
    // Schedule asynchronously on next event loop tick so HTTP responses return immediately.
    queueMicrotask(() => this.drain());

    return {
      jobId: job.id,
      accepted: true,
      queueDepth: this.pending.length,
    };
  }

  private drain(): void {
    while (this.activeCount < MAX_CONCURRENCY && this.pending.length > 0) {
      const job = this.pending.shift();
      if (!job) break;
      this.activeCount += 1;
      job.status = "running";
      job.startedAt = Date.now();
      this.updateHistory(job);

      void job
        .run()
        .then(() => {
          job.status = "completed";
          job.finishedAt = Date.now();
          this.completedCount += 1;
        })
        .catch((err) => {
          job.status = "failed";
          job.finishedAt = Date.now();
          job.error = err instanceof Error ? err.message : String(err);
          this.failedCount += 1;
          console.error(`[async-queue] ${job.kind} (${job.id}) failed:`, err);
        })
        .finally(() => {
          this.activeCount -= 1;
          this.updateHistory(job);
          if (this.pending.length > 0) {
            queueMicrotask(() => this.drain());
          }
        });
    }
  }

  private recordHistory(job: InternalJob): void {
    this.recent.unshift({
      id: job.id,
      kind: job.kind,
      status: job.status,
      enqueuedAt: job.enqueuedAt,
    });
    if (this.recent.length > MAX_HISTORY) this.recent.length = MAX_HISTORY;
  }

  private updateHistory(job: InternalJob): void {
    const idx = this.recent.findIndex((item) => item.id === job.id);
    if (idx >= 0) {
      this.recent[idx] = {
        id: job.id,
        kind: job.kind,
        status: job.status,
        enqueuedAt: job.enqueuedAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        error: job.error,
      };
    }
  }

  stats() {
    return {
      activeWorkers: this.activeCount,
      maxConcurrency: MAX_CONCURRENCY,
      pendingJobs: this.pending.length,
      completedJobs: this.completedCount,
      failedJobs: this.failedCount,
      droppedJobs: this.droppedCount,
      recent: this.recent.slice(0, 20),
    };
  }
}

const globalForQueue = globalThis as typeof globalThis & {
  __vigilAsyncQueue?: AsyncVisionQueue;
};

export const asyncVisionQueue = (globalForQueue.__vigilAsyncQueue ??= new AsyncVisionQueue());
