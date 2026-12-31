# Vigil Sentinel Pro — 100% FREE 24/7 Cloud Hosting Guide ($0, No Credit Card)

Run the full platform online **24/7** even when your **IDE, Wi-Fi, and laptop are completely turned OFF** — using three free-forever platforms that require **zero credit card**:

| Layer | Free Host | Free Resources |
| :--- | :--- | :--- |
| **Database (PostgreSQL 16)** | [Neon.tech](https://neon.tech) | Free Postgres 16 (512 MB, no card) |
| **Python AI Vision Engine (YOLO26 + InsightFace)** | [Hugging Face Spaces](https://huggingface.co/new-space) | **16 GB RAM · 2 vCPU** Docker (no card) |
| **Next.js 16 Web Dashboard** | [Vercel Hobby](https://vercel.com/new) | Free `https://*.vercel.app` (no card) |

---

## Step 1 — Free PostgreSQL Database (Neon.tech, ~1 min)
1. Go to https://neon.tech and click **Sign in with GitHub**.
2. Click **Create Project** → name it `vigil-sentinel-db` → copy the **`DATABASE_URL`** connection string (`postgresql://...?sslmode=require`).
3. Run this **one command** from your project folder to create all tables and activate the Control-only account (`organizer@vigilai.pro` / `VSP-mQxYre7DjRLF`):
   ```powershell
   node scripts/init-cloud-db.mjs --url "YOUR_NEON_DATABASE_URL"
   ```

---

## Step 2 — Free 16 GB RAM Python AI Engine (Hugging Face Spaces, ~2 min)
1. Go to https://huggingface.co/new-space and sign in.
2. Fill in:
   - **Space name**: `vigil-vision-bridge`
   - **SDK**: **Docker** → **Blank**
   - **Visibility**: **Public** *(required so Vercel can call `/health` & `/detect`, while protected by your `VISION_SERVICE_SECRET`!)* — **or Private** if you pass your HF token.
   - **Hardware**: **CPU basic · 2 vCPU · 16 GB RAM (FREE)**
3. Click **Create Space**.
4. Open the Space → **Files** tab → extract and upload the contents of **`Vigil-Sentinel-Pro-HF-Space.zip`** (`README.md`, `Dockerfile`, `vision_service/`, `config/`).
5. Open **Settings → Variables and secrets** → add Secret:
   - Name: `VISION_SERVICE_SECRET`
   - Value: *(any strong 32-char random string — save it for Step 3!)*
   - Also add `WORLD_SENTINEL_SECRET` (same or another random 32-char string).
6. Wait ~3–4 minutes for the Space status badge to turn **Running**, then copy the Space's **Direct URL**:
   - Format: `https://<your-hf-username>-vigil-vision-bridge.hf.space`
   - Verify it returns JSON by opening `<that-url>/health` in your browser.

---

## Step 3 — Free Live Next.js Website (Vercel, ~1 min)
1. Go to https://vercel.com/new and sign in with GitHub.
2. Select **`gamaali429-coder/vigil-sentinel-pro`** and click **Import**.
3. Under **Environment Variables**, add these **5 values**:
   - `DATABASE_URL` = *(your Neon URL from Step 1)*
   - `VISION_SERVICE_URL` = *(your Hugging Face Space URL from Step 2)*
   - `VISION_SERVICE_SECRET` = *(same secret you set in Step 2)*
   - `WORLD_SENTINEL_SECRET` = *(random 32-char secret)*
   - `DISABLE_QUICK_DEMO_LOGIN` = `true`
4. Click **Deploy**.
5. Share your live **`https://vigil-sentinel-pro.vercel.app`** URL with your Sir along with:
   - **Email**: `organizer@vigilai.pro`
   - **Password**: `VSP-mQxYre7DjRLF`

---

## How to Turn Access OFF or Back ON Anytime
- **Turn OFF immediately (Web App):** Open Vercel Dashboard → Project → **Settings → Deployment Protection** (or **Pause Project** / flip **Private Mode** inside the app Settings).
- **Turn OFF immediately (AI Engine):** Open Hugging Face Space → **Settings → Pause this Space** (click **Restart** anytime to turn it back ON).
- **Laptop-Only Instant Backup (0 signups):** Run `.\start-http.bat` then `.\scripts\live-tunnel.bat` — press **`Ctrl + C`** to shut it OFF anytime.

*Forensic Watermark ID: `VSP-GRADE-AEE022B490F5` · All Rights Reserved.*
