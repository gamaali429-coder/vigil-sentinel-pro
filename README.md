# Vigil Sentinel Pro — Real-Time Multi-Camera AI Vision, Face Recognition, Attendance & PPE Safety Platform

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/gamaali429-coder/vigil-sentinel-pro/blob/main/colab/Vigil_Sentinel_Pro_Colab.ipynb)
[![GitHub Repository](https://img.shields.io/badge/GitHub-vigil--sentinel--pro-181717?logo=github)](https://github.com/gamaali429-coder/vigil-sentinel-pro)

> **Academic Grading & Supervisor Evaluation Repository**  
> **Forensic Watermark ID:** `VSP-GRADE-AEE022B490F5`  
> **License:** Proprietary — All Rights Reserved (see [`PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt`](./PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt))

---

## 1. Project Overview

**Vigil Sentinel Pro** is a full-stack, real-time AI video analytics, workplace safety (PPE), automated attendance, and forensic evidence platform built for universities, offices, laboratories, factories, and multi-site operations.

It combines:
- **Frontend & API Server:** Next.js 16 (React 19 + TypeScript + Tailwind CSS v4)
- **Database:** PostgreSQL 16 + Drizzle ORM with connection pooling, automatic SSL detection for cloud databases, and transient retry handling
- **AI Vision Engine:** Python 3.12 FastAPI Vision Bridge (`vision_service/`) running **YOLO26**, **YOLO-World (open-vocabulary)**, **InsightFace ArcFace (`buffalo_l` 512-D)**, and **ONNX Runtime (CPU-optimized)** — **zero fake or mocked detections**

### Key Capabilities
- **Automated Multi-Group Attendance:** Face recognition across live cameras with `Present`, `Late`, and `Absent` tracking across 5 groups (`Students`, `Office`, `Workplace`, `Restaurant`, `Visitors`), plus real PDF, Excel (`.xlsx`), and CSV exports.
- **PPE & Safety Compliance:** Live helmet, vest, mask, and policy compliance percentages with responsible `"Possible Violation — Needs Review"` alerts.
- **Concurrent Multi-Camera Wall:** Laptop webcams, USB cameras, multiple mobile phones (via HTTPS QR code), and IP/RTSP/ONVIF CCTV streams running side by side without disconnecting each other.
- **Fail-Safe Evidence Capture:** Instant **7-shot SHA-256 photo burst** captured first, plus a **24/7 continuous rolling video buffer** that safely flushes partial clips on disconnect.
- **7-Layer Anti-False-Positive Realism Filter:** Reports exact `raw_count`, `passed_count`, and `dropped_by_layer` diagnostics live.
- **Automated Backup & Integrity System:** One-command PostgreSQL + SQLite gallery export (`npm run backup`) with SHA-256 verification (`npm run backup:verify`) and automatic rotation (keeps latest 10 backups).

---

## 2. Where This Project Runs

| Platform | What Runs | Best For |
| :--- | :--- | :--- |
| **Antigravity IDE / VS Code / Cursor** *(Windows, macOS, Linux)* | Full stack: Next.js UI + PostgreSQL + Python AI Vision Bridge (`:8001`) + Live Cameras | Complete live evaluation & development (recommended) |
| **Google Colab** *(Free Cloud CPU/GPU)* | Python AI Vision Engine (YOLO26 + InsightFace + 7-Layer Filter) — **auto-clones this public GitHub repo** | Instant zero-install AI model & photo testing |
| **Vercel** *(Cloud Web App)* | Next.js 16 web frontend & API routes (connect any PostgreSQL like Neon) | Public shareable website link |
| **Docker Compose** | Containerized web, database, and vision service | Reproducible container deployment |

---

## 3. Authorized Evaluation Accounts (Control & View Only)

Only two evaluation accounts are included. **Full-Access Administration is completely excluded** and permanently blocked from 1-click quick login on the server.

| Role | Email | Password | Permissions |
| :--- | :--- | :--- | :--- |
| **Control** (`organizer`) | `organizer@vigilai.pro` | `VSP-mQxYre7DjRLF` | Live Cameras, Real-Time Detection, Face Recognition, Demographics, Attendance, PPE & Rules, Event Gallery, Exports (PDF / Excel / CSV) |
| **View** (`viewer`) | `viewer@vigilai.pro` | `VSP-kR7nP2wX9qLm` | Read-Only Live Views, Dashboards, Alerts & Reports |

You can sign in either by typing the email/password above **or** by clicking the **Control Role** / **View Role** evaluation buttons on the sign-in screen.

---

## 4. How to Run in Antigravity IDE / VS Code / Cursor (Complete Commands)

### Prerequisites
- **Node.js 20+**
- **Python 3.12** (with `pip`)
- **PostgreSQL 16** (running locally, or a free cloud Neon PostgreSQL URL)

### Step 1 — Clone & Install Node.js Dependencies
```bash
git clone https://github.com/gamaali429-coder/vigil-sentinel-pro.git
cd vigil-sentinel-pro
npm install
```

### Step 2 — Create `.env` & Generate Cryptographic Secrets
**Windows (PowerShell / CMD):**
```powershell
copy .env.example .env
node scripts/init-secrets.mjs
```
**macOS / Linux:**
```bash
cp .env.example .env
node scripts/init-secrets.mjs
```
> Edit `DATABASE_URL` inside `.env` if your PostgreSQL username, password, or host differs from `postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/app_db`.

### Step 3 — Push Database Schema & Seed Control + View Accounts
```bash
npx drizzle-kit push --force
node scripts/seed-eval-account.mjs
```
*(For a cloud Neon/Supabase PostgreSQL URL, you can run both in one step: `node scripts/init-cloud-db.mjs --url "postgresql://..."`.)*

### Step 4 — Install Python 3.12 Vision Bridge Dependencies
**Windows (PowerShell):**
```powershell
python -m venv .venv312
.\.venv312\Scripts\python.exe -m pip install --upgrade pip
.\.venv312\Scripts\pip.exe install -r vision_service\requirements.txt
```
**macOS / Linux:**
```bash
python3 -m venv .venv312
.venv312/bin/python -m pip install --upgrade pip
.venv312/bin/pip install -r vision_service/requirements.txt
```

### Step 5 — Run the Project

#### Option A: Two IDE Terminals (Standard Developer Workflow)
- **Terminal 1 — Python AI Vision Bridge (`http://127.0.0.1:8001`):**
  ```powershell
  # Windows
  .\.venv312\Scripts\python.exe vision_service\vision_bridge_server.py --host 127.0.0.1 --port 8001

  # macOS / Linux
  .venv312/bin/python vision_service/vision_bridge_server.py --host 127.0.0.1 --port 8001
  ```
- **Terminal 2 — Next.js Web App (`http://localhost:3000`):**
  ```bash
  npm run dev
  ```
  *(To connect Android/iPhone cameras over local Wi-Fi QR code, run `npm run dev:https` instead so mobile browsers allow HTTPS camera access.)*

#### Option B: One-Command Windows Launch
```powershell
npm run start:http
```
*(Or double-click `setup-evaluation.bat` once, then `start-evaluation.bat`.)*

Open **`http://localhost:3000`**, click **Allow** for camera access if prompted, and sign in using the **Control** or **View** account from Section 3.

---

## 5. Run in Google Colab (Zero Local Install)

Click the button below to test the real **Python AI Vision Engine (`YOLO26` + `InsightFace ArcFace` + `Demographics` + `7-Layer Realism Filter`)** right in your browser:

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/gamaali429-coder/vigil-sentinel-pro/blob/main/colab/Vigil_Sentinel_Pro_Colab.ipynb)

- **Cell 2** installs Python dependencies (`ultralytics`, `insightface`, `onnxruntime`, `fastapi`, `opencv-python-headless`).
- **Cell 3** automatically clones this public GitHub repository into `/content/vigil-sentinel-pro` (no manual ZIP upload required).
- **Cell 4** runs `vision_bridge_server.py --selftest` and initializes YOLO26 + InsightFace `buffalo_l`.
- **Cell 5** runs interactive **1-photo enrolment + group photo recognition, demographics, and `Raw -> Shown` filter stats**.
- **Cell 6** launches the FastAPI Vision Bridge on port `8001` and verifies `GET /health` returns `200 OK`.

---

## 6. Strong Backup, Restore & Integrity System

| Command | Purpose |
| :--- | :--- |
| `npm run verify` | Runs `scripts/verify-manifest.mjs` — SHA-256 integrity check across every project file |
| `npm run backup` | Runs `scripts/backup-system.mjs` — exports all PostgreSQL tables (excluding live `sessions` tokens, `password_hash`, and `totp_secret`) + `universal_gallery.db` + `BACKUP_SHA256.json` with auto-rotation (keeps latest 10 backups) |
| `npm run backup:verify` | Runs `scripts/restore-backup.mjs --verify-only` — validates every file in the newest backup against `BACKUP_SHA256.json` |
| `npm run typecheck` | Runs `tsc --noEmit` across the entire TypeScript codebase |
| `npm run lint` | Runs ESLint checks |
| `npm run build` | Builds the production Next.js application |

### Health Check Endpoint
`GET /api/health` returns live JSON status for:
- PostgreSQL connectivity & latency
- Python Vision Bridge live probe (`online` with model/device or `standby` with clear reason)
- Active evaluation role scope (`["organizer", "viewer"]`, `adminExposed: false`)
- Backup script reference (`scripts/backup-system.mjs`)

---

## 7. System Architecture

```mermaid
flowchart LR
  subgraph Client["Browser / Mobile Phones (HTTPS QR)"]
    UI["Next.js 16 + React 19 UI<br/>(Live Wall, Scan, Attendance, PPE, Gallery)"]
  end

  subgraph WebServer["Next.js App Server (Port 3000)"]
    API["REST API Routes + Auth/RBAC<br/>(bcrypt + HttpOnly Sessions)"]
    PROXY["HMAC-SHA256 Signed Bridge Proxy<br/>(/api/cameras/bridge, /api/vision/detect)"]
    DB[("PostgreSQL 16 + Drizzle ORM<br/>(SSL auto-detect + retry pool)")]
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

## 8. Repository Structure

```text
vigil-sentinel-pro/
├── README.md                              # Complete setup, IDE commands, architecture & accounts
├── START-HERE-EVALUATION-GUIDE.txt        # Quick supervisor evaluation guide (Control & View)
├── PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt # Ownership notice & copyright restrictions
├── MANIFEST_SHA256.json                   # SHA-256 integrity manifest of every file
├── .github/workflows/ci-verify.yml        # Automated GitHub Actions CI verification
├── .env.example                           # Environment template (secrets stripped)
├── colab/Vigil_Sentinel_Pro_Colab.ipynb   # Auto-cloning Google Colab AI runner
├── setup-evaluation.bat                   # First-time automated Windows installer
├── start-evaluation.bat                   # Integrity check + dual-service launcher (:8001 + :3000)
├── docker-compose.yml                     # Optional containerized deployment
├── scripts/
│   ├── backup-system.mjs                  # Automated PostgreSQL + gallery DB backup + rotation
│   ├── restore-backup.mjs                 # SHA-256 backup verifier & restore helper
│   ├── init-secrets.mjs                   # Generates unique cryptographic secrets in .env
│   ├── init-cloud-db.mjs                  # Cloud PostgreSQL schema push + Control/View seed
│   ├── seed-eval-account.mjs              # Seeds Control & View accounts in PostgreSQL
│   ├── start-vigil.ps1                    # Port cleanup (3000/3001/8001) & dual launcher
│   └── verify-manifest.mjs                # Line-ending-safe SHA-256 tamper detector
├── src/                                   # Next.js 16 app, API routes, components, Drizzle DB
└── vision_service/                        # Python 3.12 FastAPI Vision Bridge (YOLO + InsightFace)
```

---

## 9. Optional Cloud Hosting

- **Vercel (Frontend):** Connect this repository in Vercel (`vercel.json` is pre-configured). Attach a free **Neon PostgreSQL** database under **Storage** and run `node scripts/init-cloud-db.mjs` to push tables and activate the Control + View accounts.
- **Free 24/7 Architecture Guide:** See [`DEPLOY-FREE-24x7.md`](./DEPLOY-FREE-24x7.md) for Vercel + Neon + Hugging Face Spaces (`Dockerfile.hf`).
- **Docker Compose:** Run `docker compose up --build` on any server with Docker installed.

---

## 10. Verified Checks & Benchmarks

| Check | Result |
| :--- | :--- |
| Automated regression suite (`scripts/verify_all.py`) | **19 / 19 passed (0 failed)** |
| Python Vision Bridge selftest (`--selftest`) | **PASS** — all 10 pillars verified |
| Group photo (`IMG_0472_original.jpg`) via `/api/vision/detect` | **HTTP 200**, `18` detections (`raw=18, passed=18`), `6` faces |
| Close-up 640×360 laptop webcam crop | **HTTP 200**, `905 ms`, `person` & `face` preserved |
| 3-of-5 temporal consensus test | `Verifying(1/3) -> Verifying(2/3) -> Identified(3/3)` |
| Attendance exports | Binary **PDF**, **XLSX**, and **CSV** verified |
| TypeScript & Python checks | `tsc --noEmit`: **0 errors** · `compileall`: **0 errors** |
| Security scan | **0** leaked `.env` secrets, **0** personal photos, **0** Admin credentials |

---

## 11. Intellectual Property & Restrictions

- **Forensic Watermark ID:** `VSP-GRADE-AEE022B490F5`
- Every source file under `src/` and `vision_service/` carries an ownership watermark and is hashed in [`MANIFEST_SHA256.json`](./MANIFEST_SHA256.json).
- Unauthorized copying, redistribution, or reuse without written permission from the author is prohibited. See [`PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt`](./PROPRIETARY_LICENSE_AND_RESTRICTIONS.txt).
