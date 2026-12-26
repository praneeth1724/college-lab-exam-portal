# College Computer Lab Examination Portal

A complete, production-ready, **100% offline-first** examination portal designed to run over a local Ethernet LAN for **100+ simultaneous students per batch** on a single lab host machine.

---

## Key Features & Security Hardening

- **100% Offline-First Academic UI:** Zero external CDNs, zero Google Fonts, local Tailwind CSS v3, system font stacks, and bundled `lucide-react` icons.
- **Multi-Batch Daily Scheduling:** Run multiple separate batches per day (`Batch 1`, `Batch 2`, `Batch 3`) with automatic server-side routing on a single lab URL (`/`), isolated question pools, optional per-batch **Access PIN**, pause/resume, `+10 Min` extensions (with explicit reopen guard for ended batches), and **Force End** confirmation dialogs.
- **Student Roster Management:** Bulk `.xlsx` and `.csv` upload powered by `exceljs` and an RFC-4180 literal CSV parser (with zero-vulnerability dependency tree, automatic case-insensitive header mapping, sample `.csv` template, upsert validation summary, and manual CRUD directory).
- **Hardened Security & Anti-Impersonation:**
  - Strict `2609`-prefix authentication (`regNumber === password`), **Strict Roster Mode** enabled by default, and optional **Access PIN** to prevent pre-exam seat squatting.
  - Single-terminal IPv4 LAN session locking with right-to-left proxy IP parsing, Admin **Unlock PC Session**, and immediate WebSocket + JWT revocation (`token_version`).
  - Domain-separated HMAC-SHA256 JWT secrets (`HS256`, `iss`/`aud` pinned), `HttpOnly` + `SameSite=Lax` cookies, async `bcrypt` hashing, and sliding-window login rate limiting.
  - Same-origin CORS & Socket.IO `allowRequest` validation (CSWSH prevention), explicit CSP `frame-ancestors 'self'`, and sandboxed `Content-Security-Policy` headers on file previews.
  - Atomic SQLite commit re-verification preventing concurrent upload races when `allow_resubmit` is disabled or a seat is unlocked mid-upload.
  - Examiner **Change Password** form (with default-password warning banner) and built-in **Audit Log** viewer (`/admin/settings`).
- **Locked Random Question Assignment & Media Streaming:** Atomic SQLite `WAL` transactions assign least-used active questions permanently per student, with zoomable image lightbox, magic-byte media verification, and HTTP `206 Partial Content` Range video streaming (blocked while paused).
- **Universal File Uploads & Streaming Archives:** Disk-streamed (`multer.diskStorage`, zero RAM buffering, free-disk preflight) uploads accepting any format up to `max_upload_mb`, verified Submission Receipt cards, sandboxed in-browser Submission Inspector modal, Windows-safe folder names, student identity snapshots preserved even if the roster is cleared, formula-safe CSV reports, per-batch `.ZIP` exports, and one-click **Full-Day Master `.ZIP`**.

---

## Tech Stack

- **Backend (`/server`):** Node.js (v22+, works on Node 22/24/26 with prebuilt `better-sqlite3` v13 N-API binaries), Express.js, Socket.IO, `better-sqlite3` v13 (WAL mode), `multer` v2, `archiver` v8, `exceljs`, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `dotenv`
- **Frontend (`/client`):** React 18, Vite, Tailwind CSS v3, `lucide-react`, `socket.io-client`, `axios`, `react-router-dom` v7
- **Deployment (`/deploy`):** `nginx.conf` (optional LAN reverse proxy with rate limiting & TLS template) & `LAN_SETUP.md` (Windows & Linux static IP, firewall, and TLS guide)

---

## Quick Start

```bash
# 1. Install dependencies for server & client
npm run setup

# 2. Customize credentials and settings before live exams
cp .env.example .env

# 3. Build the offline React production bundle
npm run build

# 4. Start the entire portal on 0.0.0.0:3000
npm start
```

- **Student Portal:** `http://<HOST_LAN_IP>:3000`
- **Examiner Portal:** `http://<HOST_LAN_IP>:3000/admin/login` (initial default: `admin` / `Admin@2026` — change immediately in `.env` or `/admin/settings`!)

### Optional Commands
- `npm test` — Runs the isolated backend integration, security regression, and 100-student concurrency test suite.
- `npm run seed:demo` — Manually populates sample roster students, questions, and batches for demo previewing (never runs automatically on `npm start`).

See [`deploy/LAN_SETUP.md`](deploy/LAN_SETUP.md) for static Ethernet IP, firewall rules, local HTTPS/TLS certificate setup, backup locations, and Nginx configuration.
