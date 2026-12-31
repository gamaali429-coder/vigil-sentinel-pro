"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  BrainCircuit,
  CheckCircle2,
  Clock,
  Database,
  FolderSync,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import type { DatasetQueueItemDto, LearningVectorDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

export function SelfLearningScreen({
  isAdmin,
  isAuthenticated,
}: {
  isAdmin: boolean;
  isAuthenticated: boolean;
}) {
  const [vectors, setVectors] = useState<LearningVectorDto[]>([]);
  const [queue, setQueue] = useState<DatasetQueueItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [form, setForm] = useState({
    label: "",
    displayName: "",
    category: "electronics" as "everyday" | "electronics" | "ppe" | "face" | "custom",
    textPrompt: "",
    notes: "",
    instantTrain: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [vecRes, qRes] = await Promise.all([api.learningVectors(), api.learningQueue()]);
      setVectors(vecRes.vectors);
      setQueue(qRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load universal training studio.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      setError("Please sign in to upload training datasets or SOP manuals.");
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (selectedFile) {
        // Universal All-File Uploader (.jpg, .png, .mp4, .mov, .docx, .pdf, .csv, .txt, .md, .json, .zip)
        const fd = new FormData();
        fd.append("file", selectedFile);
        fd.append("label", form.label.trim());
        fd.append("displayName", form.displayName.trim());
        fd.append("category", form.category);
        fd.append("textPrompt", form.textPrompt.trim());
        fd.append("notes", form.notes.trim());
        fd.append("instantTrain", String(isAdmin && form.instantTrain));

        const res = await fetch("/api/learning/upload", { method: "POST", body: fd });
        const data = (await res.json().catch(() => ({}))) as { error?: string; summary?: string; mode?: string };
        if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status})`);
        setNotice(
          data.mode === "auto_instant"
            ? `Admin Instant Train deployed! ${data.summary ?? ""}`
            : `Queued for Admin approval! ${data.summary ?? ""}`,
        );
      } else {
        if (!form.label.trim() || !form.displayName.trim()) {
          throw new Error("Attach a file OR enter both Label and Display Name.");
        }
        if (isAdmin && form.instantTrain) {
          const res = await api.enrollVector({
            label: form.label.trim(),
            displayName: form.displayName.trim(),
            category: form.category,
            textPrompt: form.textPrompt.trim(),
          });
          setNotice(`Enrolled '${res.vector.displayName}' directly (${res.embeddingDims}-D) & synced to Vision Bridge.`);
        } else {
          await api.submitDataset({
            label: form.label.trim(),
            displayName: form.displayName.trim(),
            category: form.category,
            textPrompt: form.textPrompt.trim(),
            notes: form.notes.trim(),
          });
          setNotice("Custom class submitted to Admin approval queue.");
        }
      }

      setSelectedFile(null);
      setForm({
        label: "",
        displayName: "",
        category: "electronics",
        textPrompt: "",
        notes: "",
        instantTrain: isAdmin && form.instantTrain,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Training submission failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (id: number, decision: "approved" | "rejected") => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.reviewDataset(id, {
        decision,
        reviewNotes: decision === "approved" ? "Approved & deployed to live cameras + RAG" : "Declined by Admin",
      });
      setNotice(
        decision === "approved"
          ? `Approved '${res.item.displayName}' — deployed vectors, discovered classes & RAG chunks live!`
          : `Rejected '${res.item.displayName}'.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed.");
    }
  };

  const handleDeleteVector = async (id: number) => {
    try {
      await api.deleteVector(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove vector.");
    }
  };

  const pendingCount = queue.filter((q) => q.status === "pending").length;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MetricTile label="Active Vector Classes" value={vectors.length} hint="Hot-reloaded by Vision Bridge" />
        <MetricTile label="Pending Approval Queue" value={pendingCount} hint="Manual & watched-folder items" />
        <MetricTile label="Face Identities" value={vectors.filter((v) => v.category === "face").length} hint="Attendance embeddings" />
        <MetricTile label="Max Upload Limit" value="50 MB" hint="SHA-256 + Zip-Slip Protected" />
      </div>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Panel
          className="xl:col-span-5"
          title="Universal AI Training Studio (All File Types)"
          subtitle="Upload Photos, Videos, Word (.docx), PDF, CSV, TXT, MD, JSON, or ZIP. Extracts embeddings, keyframes, CLASSES: directives & 1,200-char RAG SOP chunks."
          icon={<Upload className="w-4 h-4 text-cyan-500" />}
        >
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <Field label="Universal Training File (Photo / Video / Word / PDF / CSV / TXT / ZIP)">
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.bmp,.mp4,.mov,.avi,.mkv,.webm,.docx,.pdf,.csv,.txt,.md,.json,.zip"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className={`${inputClass} py-1.5`}
              />
              {selectedFile && (
                <p className="mt-1 text-[10.5px] text-cyan-500 font-mono">
                  Selected: {selectedFile.name} ({Math.round(selectedFile.size / 1024)} KB)
                </p>
              )}
            </Field>
            <Field label="Object / Identity Label (optional if file contains CLASSES:)">
              <input
                value={form.label}
                onChange={(e) => setForm((p) => ({ ...p, label: e.target.value }))}
                placeholder="e.g. welding shield or face:STU-2026-099"
                className={inputClass}
              />
            </Field>
            <Field label="Display Name / Document Title">
              <input
                value={form.displayName}
                onChange={(e) => setForm((p) => ({ ...p, displayName: e.target.value }))}
                placeholder="e.g. Chemical Lab MSDS Manual or Ali Hassan"
                className={inputClass}
              />
            </Field>
            <Field label="Category">
              <select
                value={form.category}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as typeof form.category }))}
                className={inputClass}
              >
                <option value="electronics">Personal Electronics</option>
                <option value="everyday">Everyday Item</option>
                <option value="ppe">Construction / Hazmat PPE</option>
                <option value="face">Student / Employee Face</option>
                <option value="custom">Custom Object / SOP Document</option>
              </select>
            </Field>
            <Field label="Notes / Prompt Hint">
              <input
                value={form.notes}
                onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Optional description or zone context"
                className={inputClass}
              />
            </Field>

            {isAdmin && (
              <label className="surface-elevated flex items-center justify-between gap-2 rounded-lg p-2.5 text-xs cursor-pointer">
                <span className="font-semibold">Admin Automatic Instant Train (bypass queue)</span>
                <input
                  type="checkbox"
                  checked={form.instantTrain}
                  onChange={(e) => setForm((p) => ({ ...p, instantTrain: e.target.checked }))}
                  className="accent-cyan-500"
                />
              </label>
            )}

            <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BrainCircuit className="w-3.5 h-3.5" />}
              {isAdmin && form.instantTrain ? "Instant Train & Hot-Reload Live" : "Process & Submit to Approval Queue"}
            </button>
          </form>

          <div className="mt-4 rounded-xl border border-token surface-elevated p-3 text-[11px] text-secondary-token">
            <p className="flex items-center gap-1.5 font-semibold text-primary-token">
              <FolderSync className="h-3.5 w-3.5 text-emerald-500" /> Zero-Click Watched Folder
            </p>
            <p className="mt-1">
              Drop any supported file into <code className="font-mono text-cyan-400">world_sentinel_outputs/auto_ingest/</code> while{" "}
              <code className="font-mono">auto_training_mode</code> is ON — Python ingests every 6s and archives to{" "}
              <code className="font-mono">processed/</code>.
            </p>
          </div>
        </Panel>

        <div className="xl:col-span-7 space-y-5">
          <Panel
            title="Universal Training Approval Queue"
            subtitle="Approve to deploy embeddings, extracted open-vocab classes & RAG SOP chunks immediately."
            icon={<Clock className="w-4 h-4 text-amber-500" />}
            actions={
              <button type="button" onClick={() => void load()} className={buttonGhost}>
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
            }
          >
            {queue.length === 0 ? (
              <EmptyState title="Queue is empty" hint="Uploaded photos, videos, Word, PDF, CSV, or ZIP files appear here." />
            ) : (
              <div className="space-y-2.5 max-h-[340px] overflow-y-auto">
                {queue.map((item) => (
                  <div
                    key={item.id}
                    className="surface-elevated flex flex-wrap items-center justify-between gap-3 rounded-xl p-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {item.imageDataUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.imageDataUrl}
                          alt={item.displayName}
                          className="h-10 w-10 rounded-lg object-cover border border-token shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold truncate">
                          {item.displayName}{" "}
                          <span className="font-mono text-[10px] text-cyan-500">[{item.label}]</span>
                          {item.fileCategory && (
                            <span className="ml-1.5 rounded bg-slate-500/20 px-1 py-0.5 text-[9px] uppercase">
                              {item.fileCategory}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-secondary-token truncate">
                          {item.extractedSummary || item.notes || item.textPrompt}
                        </p>
                        <p className="text-[10px] text-muted-token">
                          By {item.submittedBy} ({item.trainingMode || "manual"})
                          {(item.chunksJson?.length ?? 0) > 0 && ` · ${item.chunksJson?.length} RAG chunks`}
                          {(item.discoveredClassesJson?.length ?? 0) > 0 &&
                            ` · +${item.discoveredClassesJson?.length} classes`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Chip tone={item.status === "approved" ? "emerald" : item.status === "rejected" ? "red" : "amber"}>
                        {item.status.toUpperCase()}
                      </Chip>
                      {isAdmin && item.status === "pending" && (
                        <>
                          <button type="button" onClick={() => void handleReview(item.id, "approved")} className={buttonPrimary}>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button type="button" onClick={() => void handleReview(item.id, "rejected")} className={buttonDanger}>
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Live Vector Database & Active Open-Vocab Prompts"
            subtitle="Synced to Python Vision Bridge with zero camera restart."
            icon={<Database className="w-4 h-4 text-emerald-500" />}
          >
            <div className="overflow-x-auto max-h-[280px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Prompt Label</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Source</th>
                    {isAdmin && <th className="py-2">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {vectors.map((v) => (
                    <tr key={v.id}>
                      <td className="py-2 pr-3 font-semibold">{v.displayName}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-cyan-500">{v.label}</td>
                      <td className="py-2 pr-3">
                        <Chip tone={v.category === "ppe" ? "amber" : v.category === "face" ? "emerald" : "cyan"}>
                          {v.category}
                        </Chip>
                      </td>
                      <td className="py-2 pr-3 text-secondary-token">{v.source}</td>
                      {isAdmin && (
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => void handleDeleteVector(v.id)}
                            className="text-red-500 hover:bg-red-500/10 rounded p-1"
                            title="Delete class"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
