"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2, RefreshCw, ScanFace, ShieldCheck, Trash2, Upload, Users } from "lucide-react";
import { ChunkedFileUploader } from "@/components/ChunkedFileUploader";
import { RecognitionTestPanel } from "@/components/RecognitionTestPanel";
import { Banner, Chip, EmptyState, Field, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface RosterPerson {
  id: number;
  memberCode: string;
  fullName: string;
  department: string;
  roleType: string;
  groupType: "student" | "office" | "workplace" | "restaurant" | "visitor";
  groupName: string;
  consentGiven: boolean;
  shiftStart: string;
  shiftEnd: string;
}

interface GalleryPerson {
  entity_id: string;
  full_name: string;
  pose_count: number;
  has_embedding: boolean;
  ref_url: string;
}

interface PhotoCheckResult {
  name: string;
  dataUrl: string;
  ok: boolean;
  issues: string[];
  blurScore?: number;
  brightness?: number;
}

export function PeopleScreen({ canManage }: { canManage: boolean }) {
  const [subTab, setSubTab] = useState<"student" | "office" | "workplace" | "restaurant" | "visitor" | "enroll" | "test">("student");
  const [reviewStep, setReviewStep] = useState(false);
  const [roster, setRoster] = useState<RosterPerson[]>([]);
  const [gallery, setGallery] = useState<GalleryPerson[]>([]);
  const [engineLabel, setEngineLabel] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Manual enrollment form
  const [fullName, setFullName] = useState("");
  const [memberId, setMemberId] = useState("");
  const [groupType, setGroupType] = useState<"student" | "office" | "workplace" | "restaurant" | "visitor">("student");
  const [groupName, setGroupName] = useState("");
  const [department, setDepartment] = useState("General");
  const [expectedStart, setExpectedStart] = useState("09:00");
  const [expectedEnd, setExpectedEnd] = useState("17:00");
  const [consentGiven, setConsentGiven] = useState(false);
  const [checkedPhotos, setCheckedPhotos] = useState<PhotoCheckResult[]>([]);
  const [saving, setSaving] = useState(false);
  const [checkingPhoto, setCheckingPhoto] = useState(false);

  // Webcam photo capture
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camOpen, setCamOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, rRes] = await Promise.all([
        fetch("/api/universal/gallery", { cache: "no-store" }).catch(() => null),
        fetch("/api/roster", { cache: "no-store" }).catch(() => null),
      ]);
      if (gRes && gRes.ok) {
        const d = (await gRes.json()) as { entities?: GalleryPerson[]; face_engine?: string };
        setGallery(d.entities ?? []);
        setEngineLabel(d.face_engine ?? "");
      }
      if (rRes && rRes.ok) {
        const d = (await rRes.json()) as { members?: RosterPerson[] };
        setRoster(d.members ?? []);
      }
    } catch {
      setError("Could not load people directory.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(t);
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, [load]);

  const checkQuality = async (name: string, dataUrl: string) => {
    setCheckingPhoto(true);
    try {
      const res = await fetch("/api/universal/gallery/check-photo-quality", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_base64: dataUrl }),
      });
      if (res.ok) {
        const q = (await res.json()) as { ok?: boolean; issues?: string[]; blur_score?: number; brightness?: number };
        setCheckedPhotos((prev) => [
          ...prev.slice(0, 9),
          {
            name,
            dataUrl,
            ok: Boolean(q.ok),
            issues: q.issues ?? [],
            blurScore: q.blur_score,
            brightness: q.brightness,
          },
        ]);
      } else {
        setCheckedPhotos((prev) => [...prev.slice(0, 9), { name, dataUrl, ok: true, issues: ["Quality check unavailable (bridge offline)"] }]);
      }
    } catch {
      setCheckedPhotos((prev) => [...prev.slice(0, 4), { name, dataUrl, ok: true, issues: ["Quality check unavailable"] }]);
    } finally {
      setCheckingPhoto(false);
    }
  };

  const handleFilesSelected = async (files: File[]) => {
    for (const file of files.slice(0, 5)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ""));
        r.onerror = () => reject(new Error("Could not read photo."));
        r.readAsDataURL(file);
      });
      await checkQuality(file.name, dataUrl);
    }
  };

  const startWebcam = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      streamRef.current = stream;
      setCamOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      setError("Could not access webcam. Allow camera permission or upload photos instead.");
    }
  };

  const snapWebcam = async () => {
    const v = videoRef.current;
    if (!v || v.videoWidth === 0) return;
    const cap = document.createElement("canvas");
    cap.width = v.videoWidth;
    cap.height = v.videoHeight;
    cap.getContext("2d")?.drawImage(v, 0, 0);
    const dataUrl = cap.toDataURL("image/jpeg", 0.88);
    await checkQuality(`webcam_${checkedPhotos.length + 1}.jpg`, dataUrl);
  };

  const stopWebcam = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setCamOpen(false);
  };

  const enrollPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !memberId.trim()) {
      setError("Enter both Full Name and SAP/Employee ID.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const rosterRes = await fetch("/api/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberCode: memberId.trim(),
          fullName: fullName.trim(),
          department: department.trim() || "General",
          roleType: groupType === "student" ? "student" : "employee",
          groupType,
          groupName: groupName.trim(),
          consentGiven,
          shiftStart: expectedStart,
          shiftEnd: expectedEnd,
        }),
      });
      if (!rosterRes.ok) {
        const err = (await rosterRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to save person in roster.");
      }

      let uploaded = 0;
      for (const p of checkedPhotos) {
        const gRes = await fetch("/api/universal/gallery", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entity_id: memberId.trim(),
            full_name: fullName.trim(),
            category: "person",
            role_or_subcategory: groupType,
            department_or_branch: department.trim() || "General",
            image_base64: p.dataUrl,
            image_filename: p.name,
            pose: `pose_${uploaded + 1}`,
          }),
        });
        if (gRes.ok) uploaded += 1;
      }

      setNotice(
        `Enrolled ${fullName.trim()} (${memberId.trim()}) in ${groupType} group · consent=${consentGiven ? "YES" : "NO"} · ${uploaded} photo(s) indexed.`,
      );
      setFullName("");
      setMemberId("");
      setGroupName("");
      setConsentGiven(false);
      setCheckedPhotos([]);
      setReviewStep(false);
      stopWebcam();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enrollment failed.");
    } finally {
      setSaving(false);
    }
  };

  const toggleConsent = async (person: RosterPerson) => {
    const res = await fetch("/api/roster", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: person.id, consentGiven: !person.consentGiven }),
    });
    if (res.ok) {
      setNotice(`Consent ${!person.consentGiven ? "granted" : "revoked"} for ${person.fullName}. Face recognition updated immediately.`);
      await load();
    }
  };

  const deletePerson = async (member: RosterPerson | null, entityId: string, name: string) => {
    if (member) {
      await fetch(`/api/roster?id=${member.id}`, { method: "DELETE" });
    }
    await fetch(`/api/universal/gallery/${encodeURIComponent(entityId)}`, { method: "DELETE" });
    setNotice(`Removed ${name} (${entityId}).`);
    await load();
  };

  const currentGroup =
    subTab === "student" || subTab === "office" || subTab === "workplace" || subTab === "restaurant" || subTab === "visitor"
      ? subTab
      : null;
  const galleryById = new Map(gallery.map((g) => [g.entity_id, g]));
  const displayedRoster = currentGroup ? roster.filter((m) => (m.groupType || "student") === currentGroup) : [];

  return (
    <div className="space-y-4">
      <Panel
        title="People, Groups & Consent-Gated Face Recognition"
        subtitle={`Separate Student, Office & Workplace groups. Face recognition only names enrolled people with Consent checked.${engineLabel ? ` Engine: ${engineLabel}` : ""}`}
        icon={<Users className="h-4 w-4 text-emerald-500" />}
        actions={
          <div className="flex flex-wrap gap-1.5">
            {([
              ["student", "Students"],
              ["office", "Office"],
              ["workplace", "Workers"],
              ["restaurant", "Restaurant"],
              ["visitor", "Visitors"],
            ] as const).map(([g, label]) => (
              <button key={g} type="button" onClick={() => setSubTab(g)} className={subTab === g ? buttonPrimary : buttonGhost}>
                {label} ({roster.filter((m) => (m.groupType || "student") === g).length})
              </button>
            ))}
            <button type="button" onClick={() => setSubTab("enroll")} className={subTab === "enroll" ? buttonPrimary : buttonGhost}>
              <Upload className="h-3.5 w-3.5" /> Add / Bulk Import
            </button>
            <button type="button" onClick={() => setSubTab("test")} className={subTab === "test" ? buttonPrimary : buttonGhost}>
              <ScanFace className="h-3.5 w-3.5" /> Recognition Test
            </button>
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}
      </Panel>

      {subTab === "test" && <RecognitionTestPanel />}

      {subTab === "enroll" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {canManage && (
            <form onSubmit={(e) => void enrollPerson(e)} className="surface-card rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-primary-token">
                Add Person (3–5 Photos · Quality Check · Consent)
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Full Name">
                  <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g., Ayesha Siddiqui" className={inputClass} />
                </Field>
                <Field label="SAP ID / Employee ID">
                  <input value={memberId} onChange={(e) => setMemberId(e.target.value)} placeholder="e.g., 79209" className={inputClass} />
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Group">
                  <select value={groupType} onChange={(e) => setGroupType(e.target.value as typeof groupType)} className={inputClass}>
                    <option value="student">Students</option>
                    <option value="office">Office Staff</option>
                    <option value="workplace">Workers</option>
                    <option value="restaurant">Restaurant</option>
                    <option value="visitor">Visitors</option>
                  </select>
                </Field>
                <Field label="Class / Team">
                  <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="CS-4A / Finance" className={inputClass} />
                </Field>
                <Field label="Department">
                  <input value={department} onChange={(e) => setDepartment(e.target.value)} className={inputClass} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Expected Arrival">
                  <input type="time" value={expectedStart} onChange={(e) => setExpectedStart(e.target.value)} className={inputClass} />
                </Field>
                <Field label="Expected Leave">
                  <input type="time" value={expectedEnd} onChange={(e) => setExpectedEnd(e.target.value)} className={inputClass} />
                </Field>
              </div>

              <div className="rounded-xl border border-token surface-elevated p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-primary-token">
                    Photos ({checkedPhotos.length}/5 · front & both sides recommended)
                  </span>
                  <div className="flex gap-1.5">
                    <label className={buttonGhost}>
                      <Upload className="h-3.5 w-3.5" /> Upload
                      <input type="file" multiple accept="image/*" className="hidden" onChange={(e) => void handleFilesSelected(Array.from(e.target.files ?? []))} />
                    </label>
                    {!camOpen ? (
                      <button type="button" onClick={() => void startWebcam()} className={buttonGhost}>
                        <Camera className="h-3.5 w-3.5 text-sky-500" /> Webcam
                      </button>
                    ) : (
                      <>
                        <button type="button" onClick={() => void snapWebcam()} className={buttonPrimary}>Snap</button>
                        <button type="button" onClick={stopWebcam} className={buttonGhost}>Close</button>
                      </>
                    )}
                  </div>
                </div>
                {camOpen && <video ref={videoRef} muted playsInline autoPlay className="w-full max-h-48 rounded-lg bg-black object-contain" />}
                {checkingPhoto && <p className="text-[11px] text-sky-500">Checking blur, brightness & face count...</p>}
                {checkedPhotos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {checkedPhotos.map((p, i) => (
                      <div key={i} className={`rounded-lg border p-1 text-[9.5px] ${p.ok ? "border-emerald-500/50" : "border-amber-500/60"}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.dataUrl} alt={p.name} className="w-full aspect-square object-cover rounded" />
                        <p className={`truncate font-bold mt-0.5 ${p.ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                          {p.ok ? "OK" : p.issues[0] || "Warn"}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentGiven}
                  onChange={(e) => setConsentGiven(e.target.checked)}
                  className="mt-0.5 accent-emerald-600"
                />
                <span>
                  <strong className="text-primary-token">Face Recognition Consent:</strong> This person has given informed consent to be recognized on live cameras. If unchecked, they remain <strong>Unknown</strong>.
                </span>
              </label>

              {!reviewStep ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!fullName.trim() || !memberId.trim()) {
                      setError("Enter both Full Name and SAP/Employee ID before reviewing.");
                      return;
                    }
                    setError(null);
                    setReviewStep(true);
                  }}
                  className={buttonPrimary}
                >
                  Review Before Saving
                </button>
              ) : (
                <div className="rounded-xl border border-sky-500/40 bg-sky-500/8 p-3 space-y-2 text-xs">
                  <p className="font-bold text-primary-token">Review Enrolment Details</p>
                  <p className="text-secondary-token">
                    <strong>{fullName}</strong> (ID: <span className="font-mono">{memberId}</span>) · Group: <strong>{groupType}</strong> · Expected: {expectedStart}–{expectedEnd} · Photos: <strong>{checkedPhotos.length}</strong> · Consent: <strong>{consentGiven ? "YES" : "NO (will show Unknown)"}</strong>
                  </p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setReviewStep(false)} className={buttonGhost}>Back to Edit</button>
                    <button type="submit" disabled={saving} className={buttonPrimary}>
                      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      Confirm &amp; Enroll Person
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          {canManage && (
            <div className="surface-card rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-primary-token">
                Bulk Import (Folder / ZIP / CSV / Excel / PDF / CV)
              </h3>
              <ChunkedFileUploader
                target="people"
                title="Drop ID_Full_Name Folder, ZIP, CSV, Excel, PDF or DOCX"
                subtitle="Resumable upload up to 2 GB. Folder names like 79209_Muhammad_Abdullah_Ali are auto-parsed."
                onComplete={() => void load()}
              />
            </div>
          )}
        </div>
      )}

      {currentGroup && (
        displayedRoster.length === 0 && (currentGroup !== "student" || gallery.length === 0) ? (
          <EmptyState
            title={`No ${currentGroup} members enrolled yet`}
            hint="Click 'Add / Bulk Import' to enroll manually or import a folder, ZIP, CSV, Excel, or PDF roster."
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {displayedRoster.map((m) => {
              const g = galleryById.get(m.memberCode);
              return (
                <div key={m.id} className="rounded-2xl border border-token surface-card p-3 flex items-center gap-3">
                  {g?.ref_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={g.ref_url} alt={m.fullName} className="h-14 w-14 shrink-0 rounded-xl object-cover border border-token bg-slate-950" />
                  ) : (
                    <div className="h-14 w-14 shrink-0 rounded-xl border border-token grid place-items-center bg-slate-500/10">
                      <Users className="h-5 w-5 text-muted-token" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="truncate font-bold text-primary-token">{m.fullName}</p>
                    <p className="font-mono text-[10px] text-secondary-token">ID: {m.memberCode} · {m.groupName || m.department}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-1">
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => void toggleConsent(m)}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold border ${
                            m.consentGiven ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          <ShieldCheck className="h-3 w-3" /> {m.consentGiven ? "Consent ON" : "Unknown"}
                        </button>
                      ) : (
                        <Chip tone={m.consentGiven ? "emerald" : "amber"}>{m.consentGiven ? "Consented" : "No Consent"}</Chip>
                      )}
                      {canManage && (
                        <button type="button" onClick={() => void deletePerson(m, m.memberCode, m.fullName)} title="Delete" className="text-muted-token hover:text-red-500">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Also display any indexed face gallery entries not yet in roster_members */}
            {currentGroup === "student" &&
              gallery
                .filter((g) => !roster.some((m) => m.memberCode === g.entity_id))
                .map((g) => (
                  <div key={`g-${g.entity_id}`} className="rounded-2xl border border-token surface-card p-3 flex items-center gap-3">
                    {g.ref_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={g.ref_url} alt={g.full_name} className="h-14 w-14 shrink-0 rounded-xl object-cover border border-token bg-slate-950" />
                    ) : (
                      <div className="h-14 w-14 shrink-0 rounded-xl border border-token grid place-items-center bg-slate-500/10">
                        <Users className="h-5 w-5 text-muted-token" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="truncate font-bold text-primary-token">{g.full_name}</p>
                      <p className="font-mono text-[10px] text-secondary-token">ID: {g.entity_id}</p>
                      <div className="mt-1 flex items-center justify-between">
                        <Chip tone="emerald">{g.pose_count} photo(s)</Chip>
                        {canManage && (
                          <button type="button" onClick={() => void deletePerson(null, g.entity_id, g.full_name)} className="text-muted-token hover:text-red-500">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
          </div>
        )
      )}
    </div>
  );
}
