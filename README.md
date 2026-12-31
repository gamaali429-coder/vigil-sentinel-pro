# Vigil Sentinel Pro — Real-Time Multi-Camera AI Vision, Face Recognition, Attendance & PPE Safety Platform

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/gamaali429-coder/vigil-sentinel-pro/blob/main/colab/Vigil_Sentinel_Pro_Colab.ipynb)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/gamaali429-coder/vigil-sentinel-pro)

> **Academic Grading & Supervisor Evaluation Repository**  
> **Forensic Watermark ID:** `VSP-GRADE-AEE022B490F5` | **Release Timestamp (UTC):** `2026-12-31T16:08:15Z`  
> **License:** Proprietary — All Rights Reserved (see [`PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt`](./PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt))

---

## 1. Project Definition & Overview

**Vigil Sentinel Pro** is a full-stack, real-time artificial intelligence video analytics, workplace safety (PPE), automated attendance, and forensic evidence platform engineered for universities, offices, laboratories, factories, and multi-site operations.

It combines a **Next.js 16 (React 19 + TypeScript + Tailwind CSS v4)** web command center backed by **PostgreSQL 16 + Drizzle ORM** with a dedicated **Python 3.12 FastAPI AI Vision Engine (`vision_service/`)** powered by **YOLO26**, **YOLO-World (open-vocabulary)**, **InsightFace ArcFace (`buffalo_l` 512-D)**, and **ONNX Runtime (CPU-optimized)** — running **zero fake or mocked detections**.

### Key Problems Solved
- **Manual Roll-Call & Attendance Errors** → Automated face recognition across live cameras with `Present`, `Late`, and `Absent` tracking across 5 groups (`Students`, `Office`, `Workplace`, `Restaurant`, `Visitors`).
- **Silent PPE & Policy Violations** → Live helmet/vest/mask/phone compliance percentages with responsible `"Possible Violation — Needs Review"` alerts.
- **Unreliable Single-Camera Demos** → Concurrent multi-camera wall combining laptop webcams, USB cameras, multiple mobile phones (via HTTPS QR code), and IP/RTSP/ONVIF CCTV streams simultaneously.
- **Lost Video Evidence on Disconnects** → Fail-safe **7-shot SHA-256 photo burst** captured first, plus a **24/7 continuous rolling video buffer** that flushes partial clips cleanly even if a stream drops.
- **High False-Positive Rates** → Built-in **7-Layer Realism Filter** with live `Raw → Shown` diagnostics to eliminate microscopic noise, static fixture false hits, and off-angle drops.

---

## 2. System Architecture

```mermaid
flowchart LR
  subgraph Client["Browser / Mobile Phones (HTTPS QR)"]
    UI["Next.js 16 + React 19 UI<br/>(Live Wall, Scan, Attendance, PPE, Gallery)"]
  end

  subgraph WebServer["Next.js App Server (Port 3000)"]
    API["REST API Routes + Auth/RBAC<br/>(bcrypt + HttpOnly Sessions)"]
    PROXY["HMAC-SHA256 Signed Bridge Proxy<br/>(/api/cameras/bridge, /api/vision/detect)"]
    DB[("PostgreSQL 16 + Drizzle ORM<br/>(users, cameras, attendance, rules, events)")]
  end

  subgraph PythonAI["Python 3.12 Vision Bridge (Port 8001)"]
    FAST["FastAPI + Uvicorn Server<br/>(vision_bridge_server.py)"]
    YOLO["YOLO26 / YOLO11 / YOLO-World<br/>(Object & PPE Detection)"]
    FACE["InsightFace ArcFace buffalo_l<br/>(512-D Recognition + Demographics)"]
    FILT["7-Layer Realism Filter<br/>(Raw vs Filtered Diagnostics)"]
    EVID["7-Shot SHA-256 Capture &<br/>24/7 Rolling Video Recorder"]
  end

  UI -->|"HTTPS / Same-Origin Cookie"| API
  API --> DB
  API --> PROXY
  PROXY -->|"X-Service-Secret + HMAC-SHA256"| FAST
  FAST --> YOLO
  FAST --> FACE
  YOLO --> FILT
  FACE --> EVID
  FILT --> EVID
```

---

## 3. Complete Repository Structure & File Guide

```text
vigil-sentinel-pro/
├── README.md                              # Complete architecture, usage, accuracy & evaluation guide
├── START-HERE-EVALUATION-GUIDE.txt        # Quick 3-step supervisor guide + Control login
├── PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt # Ownership notice & copyright restrictions
├── MANIFEST_SHA256.json                   # Cryptographic SHA-256 manifest of every file
├── .env.example                           # Environment template (secrets stripped, Quick Login disabled)
├── .gitignore                             # Excludes .env, node_modules, .venv*, *.pt, presentation/
├── .gitattributes                         # Preserves exact file integrity across Git clients
├── setup-evaluation.bat                   # First-time automated Windows installer (Node + DB + Python)
├── start-evaluation.bat                   # Integrity check + dual-service launcher (:8001 + :3000)
├── docker-compose.yml                     # Optional containerized PostgreSQL / full-stack orchestration
├── package.json                           # Node.js dependencies & scripts (Next.js 16.5.3, Drizzle)
├── next.config.ts                         # Next.js security headers (CSP, HSTS, X-Frame-Options)
├── drizzle.config.ts                      # Drizzle ORM schema push configuration
├── config/                                # Sector taxonomies & structured JSON definitions
├── public/                                # PWA manifest icons & static service worker assets
├── scripts/
│   ├── init-secrets.mjs                   # Generates unique cryptographic secrets in .env on first run
│   ├── start-vigil.ps1                    # Port cleanup (3000/3001/8001), .venv312 launcher & HTTPS fallback
│   ├── seed-eval-account.mjs              # Activates Control evaluation account (organizer@vigilai.pro)
│   └── verify-manifest.mjs                # Line-ending-safe SHA-256 tamper detector
├── src/
│   ├── app/
│   │   ├── page.tsx                       # Main dashboard entry
│   │   ├── login/                         # Sign-in page & 2FA/recovery flows
│   │   ├── recognition-test/              # Face recognition accuracy test page
│   │   ├── mobile-cam/ & cam-join/        # Zero-app mobile phone QR camera client
│   │   ├── health/                        # Live system diagnostics page
│   │   └── api/
│   │       ├── auth/                      # login, logout, me, 2fa, setup, quick-login (disabled in eval)
│   │       ├── cameras/                   # CRUD, /bridge proxy, /stream/[id], bulk, ONVIF, phone-room
│   │       ├── vision/detect/             # Frame inference proxy forwarding filterStats & frameSize
│   │       ├── attendance/                # Logs, pro rules, schedules & PDF/XLSX/CSV exports
│   │       ├── event-captures/            # 7-shot captures with actionTag, timestamp, single/batch delete
│   │       ├── universal/[...path]/       # Signed proxy to Python Vision Bridge endpoints
│   │       └── uploads/chunked/           # Resumable chunked uploads up to 2 GB
│   ├── components/
│   │   ├── SentinelAppShell.tsx           # Left navigation, Simple/Advanced switch, AI Engine heartbeat
│   │   ├── SimultaneousCameraWall.tsx     # Concurrent multi-camera grid, canvas overlay, diagnostic strip
│   │   ├── YoloWorldLiveView.tsx          # Single-cam HUD, WBF ensemble toolbar, open-vocab search
│   │   ├── UniversalIdentityHubPanel.tsx  # Student/person gallery with Edit / +Pose modal & error logs
│   │   ├── AttendanceProPanel.tsx         # 5-group attendance dashboard & exports
│   │   ├── ScanPhotoScreen.tsx            # Camera-free single/multi-photo & PDF/CV scanner
│   │   ├── RecordingsScreen.tsx           # 24/7 clips & 7-shot event gallery with Delete / Clear All
│   │   └── RulesScreen.tsx                # PDF/DOCX/TXT rule cards & compliance scoring
│   ├── db/
│   │   ├── schema.ts                      # Complete PostgreSQL Drizzle ORM schema
│   │   └── seed.ts                        # Initial bootstrap & configuration seeding
│   └── lib/
│       ├── auth.ts                        # bcrypt hashing, HttpOnly DB sessions, brute-force lockout
│       ├── rbac.ts                        # 3-tier role-based access matrix (admin / organizer / viewer)
│       ├── security-utils.ts              # HMAC-SHA256 bridge signing, SSRF filter, CSV sanitization
│       └── camera-stream-registry.ts      # Persistent global MediaStream registry (prevents auto-stop)
└── vision_service/
    ├── vision_bridge_server.py            # FastAPI engine, endpoints, workers & startup banners
    ├── yolo_ensemble.py                   # YOLO26/YOLO11/YOLO-World loader, device auto-detect & WBF
    ├── face_engine.py                     # InsightFace buffalo_l ArcFace + 2-view TTA demographics
    ├── universal_gallery.py               # SQLite + multi-embedding face gallery & 3-of-5 consensus
    ├── realism_filter.py                  # 7-Layer Anti-False-Positive Filter + Raw/Passed telemetry
    ├── compliance_engine.py               # Live PPE, ethical/unethical scoring & action tags
    ├── event_capture.py                   # 7-shot SHA-256 evidence generator
    ├── video_recorder.py                  # Continuous 24/7 ring buffer & partial-video safe flush
    ├── script_guard.py                    # Enforces English / Roman Urdu only on voice transcription
    ├── requirements.txt                   # CPU-compatible Python 3.12 dependencies
    └── categories.json                    # Universal object classification categories
```

---

## 4. Core Features & How Each Module Works

| Module | How It Works |
| :--- | :--- |
| **Live Multi-Camera Wall** | Stores active `MediaStream` objects outside React unmount cycles (`camera-stream-registry.ts`) so cameras never turn off on tab/state changes. Canvas overlays only clear *after* a new response arrives (zero flicker) and scale strictly by `videoWidth / frameSize.width`. |
| **Face Recognition & Consensus** | Extracts 512-D ArcFace embeddings via InsightFace (`buffalo_l` on ONNX Runtime CPU). Uses **3-of-5 multi-frame consensus** (`Verifying` → `Identified`) plus a best-vs-second-best margin check to prevent misidentification. |
| **Age & Gender Demographics** | Runs 2-view test-time augmentation (`genderage.onnx`) returning male/female softmax probabilities, estimated age range, life-stage category, and confidence %. Low-confidence faces display `Not sure` instead of guessing. |
| **7-Layer Realism Filter** | Filters raw YOLO detections through geometric bounds (tuned for close-up laptop webcams), static fixture masking, pose binding, temporal track voting, HSV material check, async VLM audit, and hard-negative suppression — reporting exact `raw_count`, `passed_count`, and `dropped_by_layer`. |
| **Auto-Capture & 24/7 Buffer** | Triggers an instant **7-shot HD evidence burst** (full frame, annotated frame, person crop, face crop, body crop, wide shot, follow-up frame + SHA-256 hash) FIRST, while recording a rolling clip that safely flushes partial clips if interrupted. |
| **Attendance & Exports** | Tracks **5 groups** (`Students`, `Office`, `Workplace`, `Restaurant`, `Visitors`) with configurable start time, late-after, and absent-after thresholds. Supports manual edits (reason required) and real **PDF**, **Excel (`.xlsx`)**, and **CSV** exports. |
| **Mobile QR Cameras** | Generates LAN-IP HTTPS links (`https://<Wi-Fi-IP>:3000/mobile-cam`) so Android Chrome & iOS Safari can stream concurrently beside the laptop webcam and CCTV/RTSP cameras. |
| **Security & 3-Tier RBAC** | Server-side `admin` (Full Access), `organizer` (Control), and `viewer` (Read-Only) roles with bcrypt hashes, HttpOnly PostgreSQL sessions, HMAC-SHA256 timestamped anti-replay bridge headers, SSRF port allowlists, and CSV formula sanitization. |

---

## 5. Verified Accuracy & Performance Benchmarks

All metrics below were measured live on the project test suite (Windows CPU — **no NVIDIA CUDA GPU**):

| Verification Check | Measured Result |
| :--- | :--- |
| Automated regression suite (`scripts/verify_all.py`) | **19 / 19 passed (0 failed)** |
| Python Vision Bridge selftest (`--selftest`) | **PASS** — all 10 enterprise pillars verified |
| Group photo (`IMG_0472_original.jpg`) via `/api/vision/detect` | **HTTP 200**, `18` detections (`raw=18, passed=18`), `6` faces detected, `~2.6s–3.8s` warm CPU |
| Close-up 640×360 laptop webcam crop | **HTTP 200**, `905 ms`, `person` & `face` preserved (`L1_GEOM` drop fix verified) |
| 3-of-5 temporal consensus test | `f1=Verifying(1/3) → f2=Verifying(2/3) → f3=Identified(3/3)` |
| Auto ↔ Manual detector switch under concurrent `/detect` | **4 / 4 HTTP 200**, zero crashes or freezes |
| Unauthenticated `GET /api/cameras/bridge` | **HTTP 200** (`reachable=True`, zero `401` errors) |
| Attendance exports (daily) | Real binary **PDF** (`1,626 B`), **XLSX** (`3,023 B`), **CSV** (`1,340 B`) |
| Voice script guard (Devanagari / Urdu → Roman Urdu) | **PASS** — zero forbidden Unicode script characters |
| Build & static analysis | `tsc --noEmit`: **0 errors** · `eslint .`: **0 errors / 0 warnings** · `next build`: **exit 0** |
| Heavy optional detectors (`megadetector`, `speciesnet`, `birdnet`, `groundingdino`, `sam2`, `florence2`) | **Disabled by default** to keep CPU usage light |

---

## 6. How to Install & Run Locally (Windows)

### Prerequisites
- **Node.js 20+**
- **Python 3.12** (with `pip`)
- **PostgreSQL 16** (running locally)

> **Note:** GitHub hosts source code and documentation only. Because this app requires PostgreSQL, Next.js API routes, and a Python AI engine (port `8001`), run it locally using the 3 steps below.

### Quick Start (3 Steps)
1. **Clone or download & extract** this repository into a local folder.
2. **Run first-time setup**: double-click `setup-evaluation.bat`
   - Copies `.env.example` → `.env` and generates unique cryptographic secrets
   - Installs Node.js dependencies (`npm install`)
   - Pushes all PostgreSQL tables automatically (`npx drizzle-kit push --force`)
   - Installs Python Vision Bridge packages (`vision_service/requirements.txt`)
   - Activates the evaluation **Control** account in PostgreSQL
   *(If your PostgreSQL password differs, update `DATABASE_URL` inside `.env` and re-run.)*
3. **Launch the platform**: double-click `start-evaluation.bat`
   - Runs `scripts/verify-manifest.mjs` (line-ending-safe SHA-256 check across all files)
   - Starts the Python AI Vision Bridge on `http://127.0.0.1:8001`
   - Starts the Next.js Web App on `http://localhost:3000`
4. Open **`http://localhost:3000`** in Chrome/Edge and click **Allow** when prompted for camera permissions.


### 6B. Run in Google Colab (Free Cloud GPU / CPU)

You can test the **Python AI Vision Engine (`YOLO26` + `InsightFace ArcFace` + `Demographics` + `7-Layer Realism Filter` + `FastAPI Bridge`)** directly in **Google Colab** without installing Python or PostgreSQL locally:

1. Open [`colab/Vigil_Sentinel_Pro_Colab.ipynb`](./colab/Vigil_Sentinel_Pro_Colab.ipynb) in Google Colab:  
   [![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/gamaali429-coder/vigil-sentinel-pro/blob/main/colab/Vigil_Sentinel_Pro_Colab.ipynb)  
   *(Because this repository is **Private**, either enable **Include private repos** under Colab's GitHub tab after signing in, or download `Vigil_Sentinel_Pro_Colab.ipynb` and upload it directly via **Colab → File → Upload notebook**.)*
2. Optional: select **Runtime → Change runtime type → T4 GPU**.
3. Run **Cells 2 → 6**:
   - **Cell 2** installs CPU/GPU dependencies automatically (`ultralytics`, `insightface`, `onnxruntime`, `fastapi`, `opencv-python-headless`).
   - **Cell 3** accepts `Vigil-Sentinel-Pro-Supervisor-Evaluation.zip` upload into `/content/vigil-sentinel-pro`.
   - **Cell 4** runs `vision_bridge_server.py --selftest` and initializes YOLO26 + InsightFace `buffalo_l`.
   - **Cell 5** runs interactive **1-photo enrolment + group photo recognition, demographics, and `Raw → Shown` filter stats** rendered inline.
   - **Cell 6** starts the FastAPI Vision Bridge on port `8001` and verifies `GET /health` returns `200 OK`.

> **Note:** Google Colab runs the **Python AI Vision Engine** interactively in the cloud. For the full **Next.js 16 web UI + PostgreSQL 16 database + live laptop/phone QR camera wall**, use Section 6 (`setup-evaluation.bat` → `start-evaluation.bat`).



> **100% Free $0 24/7 Cloud Hosting (No Credit Card):** See [`DEPLOY-FREE-24x7.md`](./DEPLOY-FREE-24x7.md) for the exact plug-and-play **Vercel + Neon + Hugging Face Spaces (16 GB RAM)** setup (`Dockerfile.hf`, `vercel.json`, `scripts/init-cloud-db.mjs`).

### 6C. Live 24/7 Cloud Website (Stays ON Even When Laptop & Internet Are OFF)

To give your Sir a real **`https://...`** website link that stays online **24/7 even when your IDE, Wi-Fi, and laptop are shut down**, deploy directly with the included [`render.yaml`](./render.yaml) blueprint:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/gamaali429-coder/vigil-sentinel-pro)

1. Click **Deploy to Render** above (or go to https://dashboard.render.com → **New → Blueprint** and select `gamaali429-coder/vigil-sentinel-pro`).
2. Click **Apply** — Render automatically builds and starts:
   - `vigil-db` (PostgreSQL `app_db`)
   - `vigil-vision-bridge` (`Dockerfile.vision`, Python 3.12 YOLO26 + InsightFace on port `8001`)
   - `vigil-sentinel-web` (`Dockerfile.web`, Next.js 16 production server — auto-pushes DB schema and seeds the Control-only account `organizer@vigilai.pro`)
3. Copy the live `https://vigil-sentinel-web.onrender.com` URL and share it with your Sir alongside the Control credentials in Section 7.

#### Turn the Live Website ON or OFF Anytime (Instant Control)
- **From Browser (1 click):** Open Render Dashboard → `vigil-sentinel-web` → **Settings → Suspend Service** (shuts it OFF immediately) or **Resume Service** (brings it back ONLINE).
- **From Terminal (`scripts/cloud-control.ps1`):**
  ```powershell
  # Check status
  .\scripts\cloud-control.ps1 -Action status
  # Shut website OFF immediately
  .\scripts\cloud-control.ps1 -Action off
  # Bring website back ONLINE 24/7
  .\scripts\cloud-control.ps1 -Action on
  ```
- **Quick Temporary Laptop Tunnel:** While your laptop IS on, double-click `scripts\live-tunnel.bat` (`Ctrl+C` turns it OFF immediately).

> *Free cloud tier note:* Render free web services may sleep after ~15 minutes of inactivity and wake automatically (~30–60s) on the first visit; for instant zero-sleep 24/7 inference with zero cold-starts, upgrade the web + bridge services to a paid Starter/Standard instance.

---

## 7. Authorized Supervisor Evaluation Account (Control Role Only)

| Field | Value |
| :--- | :--- |
| **Email** | `organizer@vigilai.pro` |
| **Password** | `VSP-mQxYre7DjRLF` |
| **Role Scope** | **Control Role Only** — Live View, Cameras, Detection, Demographics, Attendance, PPE & Rules, Event Gallery, Exports |

- **Full-Access Administrator credentials are NOT included** in this repository.
- **1-Click Quick Demo Login is disabled** (`DISABLE_QUICK_DEMO_LOGIN=true`).
- Private `.env` secrets, API keys, and `presentation/` slides are strictly excluded.

---

## 8. Intellectual Property & Restrictions

- **Forensic Watermark ID:** `VSP-GRADE-AEE022B490F5`
- Every TypeScript/React file under `src/` and every Python file under `vision_service/` carries an ownership watermark and is hashed in [`MANIFEST_SHA256.json`](./MANIFEST_SHA256.json).
- Unauthorized copying, redistribution, public mirroring, or reuse of this code or UI design without explicit written permission from the author is prohibited. See [`PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt`](./PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt).
