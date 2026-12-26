# College Computer Lab Examination Portal

A complete, production-ready, **100% offline-first** examination portal designed to run over a local Ethernet LAN for **100+ simultaneous students per batch** on a single lab host machine.

---

## Features

- **100% Offline-First Academic UI:** Zero external CDNs, zero Google Fonts, local Tailwind CSS v3, system font stacks, and bundled `lucide-react` icons.
- **Multi-Batch Daily Scheduling:** Run multiple separate batches per day (`Batch 1`, `Batch 2`, `Batch 3`) with automatic student routing on a single lab URL (`/`), isolated question pools, pause/resume, `+10 Min` extensions, and permanent end-of-batch locking.
- **Student Roster Management:** Bulk `.xlsx`, `.xls`, and `.csv` upload with automatic case-insensitive header mapping, sample template download (`.csv`), upsert validation summary (Added / Updated / Skipped rows with exact reasons), and manual CRUD directory.
- **Security & Anti-Impersonation:** `2609`-prefix authentication (`regNumber === password`), optional Strict Roster Mode, single-terminal IPv4 LAN session locking with Admin **Unlock PC Session**, and isolated `HttpOnly` JWT cookies for Admin and Student sessions.
- **Live Examiner Dashboard (`/admin`):** Real-time Socket.IO monitoring (with 10s fallback polling), KPI cards, search & status filters, Question Bank Manager with image/video attachments, and Institution Settings.
- **Locked Random Question Assignment & Media Streaming:** Atomic SQLite `WAL` transactions assign least-used active questions permanently per student, with zoomable image lightbox and HTTP `206 Partial Content` Range video streaming.
- **Universal File Uploads & Streaming Archives:** Disk-streamed (`multer.diskStorage`, zero RAM buffering) uploads accepting any file format up to `max_upload_mb`, verified Submission Receipt cards, sandboxed in-browser Submission Inspector modal, per-batch `.ZIP` exports, and one-click **Full-Day Master `.ZIP`** (`full_day_master_report.csv` + per-batch reports + student folders).

---

## Tech Stack

- **Backend (`/server`):** Node.js (v20+), Express.js, Socket.IO, `better-sqlite3` (WAL mode), `multer`, `archiver`, `xlsx`, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `dotenv`
- **Frontend (`/client`):** React 18, Vite, Tailwind CSS v3, `lucide-react`, `socket.io-client`, `axios`, `react-router-dom` v6
- **Deployment (`/deploy`):** `nginx.conf` (optional LAN reverse proxy on port `80`) & `LAN_SETUP.md` (Windows & Linux static IP / firewall guide)

---

## Quick Start

```bash
# 1. Install dependencies for server & client
npm run setup

# 2. (Optional) Customize credentials and college name
cp .env.example .env

# 3. Build the offline React production bundle
npm run build

# 4. Start the entire portal on 0.0.0.0:3000
npm start
```

- **Student Portal:** `http://<HOST_LAN_IP>:3000`
- **Examiner Portal:** `http://<HOST_LAN_IP>:3000/admin/login` (default seeded credentials: `admin` / `Admin@2026` — change in `.env` before production use!)

### Optional Commands
- `npm test` — Runs the isolated backend integration & 100-student concurrency test suite.
- `npm run seed:demo` — Manually populates sample roster students, questions, and batches for demo previewing (never runs automatically on `npm start`).

See [`deploy/LAN_SETUP.md`](deploy/LAN_SETUP.md) for static Ethernet IP, firewall rules, backup locations, and Nginx configuration.
