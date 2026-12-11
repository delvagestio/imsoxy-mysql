# Oxygen Commerce IMS — Inbound Management System (MySQL Edition) v1.5.7

[![CI](https://github.com/delvagestio/imsoxy-mysql/actions/workflows/ci.yml/badge.svg)](https://github.com/delvagestio/imsoxy-mysql/actions/workflows/ci.yml)
![Environment](https://img.shields.io/badge/environment-Production-16a34a?style=flat-square)
![Version](https://img.shields.io/badge/version-1.5.7%20(Hardened)-0077d8?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%20ESM-339933?style=flat-square&logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4.21-000000?style=flat-square&logo=express&logoColor=white)
![MariaDB / MySQL](https://img.shields.io/badge/MariaDB%20%2F%20MySQL-database__imsoxycom-4479A1?style=flat-square&logo=mysql&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4.3-06B6D4?style=flat-square&logo=tailwind-css&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Production%20Ready-2496ED?style=flat-square&logo=docker&logoColor=white)

**Oxygen Commerce IMS (Inbound Management System)** is an end-to-end warehouse inbound operations platform built for **Oxygen Commerce Warehouse Bekasi**. It coordinates the entire receiving lifecycle—from seller arrival scheduling and Advance Shipping Notice (ASN) document intake to gate check-in/out, automated daily queueing, unloading & Quality Control (QC), discrepancy reports (*Berita Acara*), Purchase Order / Delivery Note (*Surat Jalan*) templates, SKU master data, seller issue tickets, and real-time Service Level Agreement (SLA) monitoring.

Designed for both **warehouse operations teams** (security, unloading, QC, admin, and management) and **engineering teams**, the platform runs on a hardened **Node.js + Express + MariaDB/MySQL** backend with **Server-Sent Events (SSE)** live synchronization and flexible media storage (local disk or S3/MinIO).

![Oxygen Commerce IMS Inbound Process Flow](docs/Flow_IMS_Oxygen_Commerce.png)

> An editable Microsoft Visio source diagram is available at [`docs/Flow_IMS_Oxygen_Commerce.vsdx`](docs/Flow_IMS_Oxygen_Commerce.vsdx).

---

## Table of Contents

- [At a Glance: How the Inbound Workflow Works](#at-a-glance-how-the-inbound-workflow-works)
- [Core Features & Operational Modules](#core-features--operational-modules)
- [Architecture & Tech Stack](#architecture--tech-stack)
- [Repository Structure](#repository-structure)
- [Database Schema (23 Tables)](#database-schema-23-tables)
- [Security & Production Hardening](#security--production-hardening)
- [Getting Started (Local Development)](#getting-started-local-development)
- [Production Deployment (Docker + External MariaDB)](#production-deployment-docker--external-mariadb)
- [API Reference Overview](#api-reference-overview)
- [NPM Scripts, Testing & CI/CD](#npm-scripts-testing--cicd)
- [Documentation & Repository Hygiene](#documentation--repository-hygiene)

---

## At a Glance: How the Inbound Workflow Works

Whether you are an operations manager, warehouse supervisor, or developer onboarding onto the project, here is how a truck moves through the system in six clear stages:

1. **Arrival Scheduling & ASN Intake:** Sellers or inbound admins book delivery slots (`Daily`, `Weekly`, or `Monthly` views) subject to an automated `20:00 WIB` operational cutoff and automatic skipping of Sundays and Indonesian national holidays. Each schedule can attach and preview an **ASN document** (`inbound_asn`).
2. **Gate Check-In & Daily Queue:** Security logs vehicle arrival (`Gate-In`), capture photos are automatically watermarked with WIB timestamps, and the system issues a sequential daily queue number (`001`, `002`, ...) alongside optional Text-to-Speech (TTS) audio announcements.
3. **Unloading & Quality Control (QC):** Warehouse teams record unloading start/finish times, pallet/carton/unit counts, brand details, and four-stage photo/PDF evidence (up to `60 MB` payloads).
4. **Delivery Notes (*Surat Jalan*) & Discrepancy Reports (*Berita Acara*):** Admins manage SKU-validated PO / *Surat Jalan* templates (`inbound_po_templates`)—individually or via Excel upload—generate formal PDFs, and file *Berita Acara* (`ba_documents`) whenever physical counts differ from paperwork.
5. **Seller Follow-Up & Issue Resolution:** Any receiving discrepancy or rejection creates a multi-ticket thread (`#TKT`) with an organized queue, photo attachments, group discussion chat, ticket locking on closure, and status history.
6. **Live SLA Monitoring:** Every screen updates in real time via SSE (`/api/meta/stream`), tracking **Queue SLA** (max 2h), **Unloading SLA** (max 4h), **Vehicle Turnaround SLA** (max 16h), and **Seller Follow-Up SLA** through interactive charts and mobile-friendly views.

---

## Core Features & Operational Modules

1. **Real-Time Inbound Monitoring & SLA Dashboard**
   - Tracks operational SLAs (`Queue`, `Unloading`, `Turnaround`, and `Follow-Up Seller`) with **Chart.js** visualizations, live tickers, and automatic schedule accuracy matching (*Scheduled* vs *Unscheduled*).
   - Broadcasts state changes instantly across all connected browsers via **SSE** (`server/sse/sseHub.js`).

2. **Inbound Scheduling, Holidays & ASN Management**
   - Interactive calendar and H+1 reporting table enforcing the `20:00 WIB` cutoff rule and skipping Sundays and official holidays (`/api/holidays`).
   - Integrated **Inbound ASN** workflow (`asnController.js`, `asnStorageService.js`, `asnValidator.js`) supporting PDF/image uploads, magic-byte file verification, file replacement, and signed preview URLs (`/api/schedules/:scheduleId/asn`).

3. **Gate Operations & Automated Queue Sequencing**
   - Records `Gate-In`, `Gate-Out`, and `Reject` events with atomic daily queue numbering (`/api/gate/sequence/today`).
   - Captures Canvas-watermarked gate photos (`public/ops.js`) and triggers spoken queue alerts (`public/speaker-alert.js`).

4. **Unloading, QC & Presigned Object Storage**
   - Tracks unloading progress (`inbound_unloading`), QC checks, and multi-photo/PDF uploads (`inbound_photos_gate`, `inbound_photos_unloading`, `inbound_pdf_documents`).
   - Stores binary assets in `media_objects` backed by either local disk (`storage/objects`) or any **S3 / MinIO**-compatible endpoint (`server/services/objectStorage.js`) using HMAC-signed upload/download URLs (`/api/media/presign-put`, `/commit`, `/presign-get`), with client-side expiry checks, IndexedDB presigned-URL sanitization, and automatic one-shot image/PDF recovery when signed URLs expire.

5. **Berita Acara (BA) & Formal PDF Export**
   - Links discrepancy reports (`ba_documents`) to affected vehicles (`ba_document_armada`) and SKU line items (`ba_document_lines`) comparing *Surat Jalan* quantities against physical counts.
   - Generates client-side formal PDF reports with **jsPDF** and **jsPDF-AutoTable** (`public/export.js`).

6. **PO / Surat Jalan Templates & Master SKU Catalog**
   - Manages PO / *Surat Jalan* templates (`inbound_po_templates`, `inbound_po_template_items`) with strict `master_sku` validation, manual entry, Excel bulk import via **SheetJS (`xlsx`)**, Receiving (ASN) PDF generation displaying `No. Invoice` below `Brand` (automatically populated from linked Schedule Inbound notes with `-` fallback and manual edit override), and server-side PDF rendering & verification (`poPdfRenderer.js`, `/api/po-templates/:id/pdf`).
   - Maintains the warehouse SKU catalog (`master_sku`) with server-first MySQL persistence, dimensions, automated CBM ($m^3$) calculation, `FEFO`/`FIFO`/`LIFO` handling rules, 3-column duplicate filtering (`Kode SKU`, `SKU Deskripsi`, `SKU Varian`) on single (`POST /api/master-sku`, returning HTTP `409`) and partial chunked batch imports (`POST /api/master-sku/batch`, skipping only duplicates while inserting all valid non-duplicate rows), explicit row updates (`PUT /api/master-sku/:id`), and live `MASTER_SKU` SSE synchronization.

7. **Follow-Up Ticket Queue, Discussion Room & Ticket Locking**
   - Multi-ticket seller issue tracking (`inbound_followups`, `inbound_followup_submissions`) with queue prioritization (`/api/queue/tickets`), discussion workspace (`queueController.js`), immutable message sender authorship (`fuController.js` preserving original Full Name, username, and role across concurrent/compat replies), recovery tooling (`scripts/repair-fu-message-senders.mjs`), and role-gated ticket closure (`ticketLockService.js`) that returns HTTP `423 Locked` when attempting to reply to closed tickets.

8. **Granular RBAC, Authentication & Audit Logging**
   - Supports 9 operational roles (`roles`, 57+ permission flags including `permission_input_asn`, `permission_preview_sj`, and `can_close_fu_ticket`) enforced centrally by `rbacMiddleware.js` and inspectable via `/api/rbac/routes`.
   - Authenticates users with **Argon2id** password hashing (with automatic upgrade from legacy scrypt/plain hashes), `httpOnly` access/refresh cookies, atomic refresh token rotation (`auth_refresh_tokens`), login rate limiting, and sensitive-action auditing (`audit_logs`).

9. **Schema Explorer, Health Probes & Compatibility Layer**
   - Built-in database schema & table preview inspector (`/api/database/schema`), activity notifications (`activity_notifications`), and Kubernetes/Docker-ready liveness and readiness probes (`/health`, `/ready`, `/api/health`).
   - Includes a `/oxygen_bekasi/*.json` compatibility router (`server/routes/compat.js`) for legacy non-BA modules, while runtime Firebase sync (`POST /api/sync/firebase-to-mysql`) is disabled (`HTTP 410 Gone`) as the application operates directly on MySQL (`scripts/sync-firebase-to-mysql.js` remains as a manual CLI archive).

---

## Architecture & Tech Stack

```mermaid
flowchart LR
  Users["Warehouse Ops & Mobile Browsers"] --> Proxy["Cloudflare / Reverse Proxy"]
  Proxy --> Express["Express 4.21 Server (Port 5000)"]
  Express --> MW["Security Headers, Pino Logger, Auth & RBAC Middleware"]
  MW --> API["REST API (/api/*), Health Probes & SSE Hub"]
  MW --> Compat["RTDB Compat Layer (/oxygen_bekasi/*.json)"]
  API --> DB["MariaDB / MySQL Pool (database_imsoxycom, 23 Tables)"]
  API --> Storage["Media Storage (Local storage/objects or S3/MinIO)"]
```

| Layer | Technologies & Key Modules |
| :--- | :--- |
| **Production Frontend** | HTML5 (`index.html`), Modular Vanilla JS (`public/*.js`: `boot-session.js`, `auth.js`, `core.js`, `db.js`, `ops.js`, `monitor.js`, `schedule-inbound.js`, `master-sku.js`, `export.js`, `queue-seq.js`, `speaker-alert.js`), **Tailwind CSS 4.3**, **Chart.js**, **jsPDF + AutoTable**, **SheetJS (`xlsx`)**, **Vite 8.3** (builds to `dist/`) |
| **React / TS Modules** | **React 19 + TypeScript** feature modules in `src/features/` (`discussion`, `documents`, `followups`, `office-workspace`, `queue`, `schedules`), type-checked via `tsc --noEmit` in CI |
| **Backend Runtime** | **Node.js 22 (ESM)**, **Express 4.21** (`server/app.js`, `server/server.js`), **Zod 4.6** (`server/config/env.js`), **Pino 10.4** (`server/utils/logger.js`), **Argon2 0.45** (`server/utils/authSecurity.js`), **SSE Hub** (`server/sse/sseHub.js`) |
| **Database & Storage** | **MariaDB 11.4+ / MySQL** via `mysql2/promise` (`InnoDB`, `utf8mb4`, `dateStrings: true` for WIB timestamps) + **Object Storage** (local `storage/objects` or S3/MinIO presigned URLs) |
| **Dev & Container Infra** | **Vite Dev Server** (`:3002` proxying `/health`, `/ready`, `/api`, `/oxygen_bekasi` to `:5000`), **Docker** multi-stage Node 22 Alpine image, **Docker Compose**, **GitHub Actions CI** |

---

## Repository Structure

```text
.
├── index.html                  # Primary web application entry point (production UI)
├── vite.config.ts              # Vite 8 build & dev proxy configuration (:3002 -> :5000)
├── tsconfig.json               # TypeScript compiler configuration for src/
├── package.json                # Dependencies and NPM scripts (dev, build, lint, test, db)
├── Dockerfile                  # Multi-stage production container image (Node 22 Alpine, non-root)
├── docker-compose.yml          # Production app container wired to external MariaDB & ./storage/objects
├── .env.example                # Local development environment template
├── .env.production.example     # Production environment template (homeserver / Docker)
├── .github/workflows/ci.yml    # GitHub Actions CI: Lint -> Typecheck -> Test -> Build
├── docs/
│   ├── Flow_IMS_Oxygen_Commerce.png     # End-to-end inbound process diagram
│   ├── Flow_IMS_Oxygen_Commerce.vsdx    # Editable Visio diagram
│   ├── PRODUCTION_DEPLOY.md             # Ubuntu + Docker + Cloudflare deployment runbook
│   ├── RELEASE_NOTES.md                 # Tracked release summary
│   └── HANDOVER_GELOMBANG_BERIKUTNYA.md # Next-wave React integration handover notes
├── public/                     # Production modular JS, CSS, icons, and SKU seed assets
├── src/features/               # Type-checked React 19 + TypeScript feature modules
├── server/
│   ├── app.js                  # Express app factory (proxy trust, CORS, security headers, routes)
│   ├── server.js               # HTTP server bootstrap & graceful shutdown
│   ├── config/                 # bootEnv.js, Zod env validation (env.js), MySQL pool (database.js)
│   ├── controllers/            # Domain controllers (auth, gate, unloading, asn, queue, po, ba, media, etc.)
│   ├── middleware/             # securityMiddleware.js, rbacMiddleware.js, requestLogger.js
│   ├── routes/                 # api.js (/api/*), health.js (/health, /ready), compat.js
│   ├── services/               # asnStorageService, auditLogger, documentPreviewService, masterSkuService, objectStorage, ticketLockService, poPdfRenderer
│   ├── sse/                    # sseHub.js (real-time Server-Sent Events broadcaster)
│   ├── utils/                  # authSecurity.js, compatAdapter.js, logger.js, requestContext.js, sqlDate.js
│   └── validators/             # asnValidator.js, poSchema.js
├── migration_sql/              # Idempotent DDL schemas (06_schema_*.sql through 10_schema_*.sql)
├── scripts/                    # Lint runner, DDL/media/Argon2 migration scripts, Firebase sync & cleanup
└── tests/                      # 11 Node unit test suites (.test.mjs) + 7 QA/UAT/mobile suites (.test.cjs)
```

---

## Database Schema (23 Tables)

The default database schema `database_imsoxycom` comprises **23 tables** organized across six operational domains:

- **Auth, Security & System:** `users`, `roles`, `auth_refresh_tokens`, `audit_logs`, `system_meta_sync`, `activity_notifications`
- **Queue, Gate & Unloading:** `daily_queue_sequence`, `inbound_gate`, `inbound_unloading`
- **Media, Object Storage & PDFs:** `media_objects`, `inbound_photos_gate`, `inbound_photos_unloading`, `inbound_pdf_documents`
- **Berita Acara (Discrepancy Reports):** `ba_documents`, `ba_document_armada`, `ba_document_lines`
- **Schedules, ASN & PO / Surat Jalan:** `inbound_schedules`, `inbound_asn`, `inbound_po_templates`, `inbound_po_template_items`
- **Master Data & Follow-Up Tickets:** `master_sku`, `inbound_followups`, `inbound_followup_submissions`

Idempotent schema upgrades live in [`migration_sql/`](migration_sql/10_schema_inbound_asn.sql) (`06_schema_v157_po_templates_and_rbac.sql` through `10_schema_inbound_asn.sql`), paired with Node migration scripts in `scripts/`.

---

## Security & Production Hardening

- **Password & Session Security:** Passwords use **Argon2id** (`argon2`) with automatic migration from legacy hashes on login. Sessions use signed `httpOnly` cookies (`AUTH_TOKEN_SECRET`, minimum 16 characters in production) and database-backed refresh tokens (`auth_refresh_tokens`) rotated atomically (`FOR UPDATE` + `NOW()`), with automatic same-origin `HTTP 401` token refresh and request retry in `public/db.js` (`fetchNoCache`).
- **Centralized RBAC Enforcement:** Route permissions are mapped declaratively in `server/middleware/rbacMiddleware.js` and enforced across both `/api/*` and compatibility endpoints when `STRICT_RBAC=true`.
- **Reverse Proxy & Network Hardening:** Supports `TRUST_PROXY` (for Cloudflare / Nginx / Caddy), reads `CF-Connecting-IP` safely for rate limiting (`requestContext.js`), strips `X-Powered-By`, enforces allowlisted `CORS_ORIGINS` in production, and redacts sensitive fields (`password`, `authorization`, cookies) in **Pino** logs.
- **Upload & XSS Protection:** Media controllers allow only verified image and PDF MIME types (blocking HTML/SVG to prevent stored XSS) and validate file headers with magic-byte checks before persisting.
- **Fail-Fast Configuration:** `server/config/bootEnv.js` validates all required variables via **Zod** at startup and exits cleanly if production secrets or DB credentials are missing.
- **Non-Root Container Runtime:** `Dockerfile` runs as the unprivileged `node` user (`UID 1000`) on Node 22 Alpine.

---

## Getting Started (Local Development)

### Prerequisites
- **Node.js 22+** and `npm`
- **MariaDB 11.4+** or **MySQL 8.0+** running locally or remotely

### Installation

1. **Clone the repository and install dependencies:**
   ```bash
   git clone https://github.com/delvagestio/imsoxy-mysql.git
   cd imsoxy-mysql
   npm ci --legacy-peer-deps
   ```

2. **Create your local `.env` file from the template:**
   ```bash
   cp .env.example .env
   ```
   Review `.env` and set your local database credentials and secrets:
   ```env
   NODE_ENV=development
   PORT=5000
   LOG_LEVEL=info

   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=your-db-password
   DB_NAME=database_imsoxycom
   DB_CONNECTION_LIMIT=20

   AUTH_TOKEN_SECRET=replace-with-a-long-random-secret-min-16-chars
   COOKIE_SECURE=false
   STRICT_RBAC=false
   TRUST_PROXY=1
   CORS_ORIGINS=http://localhost:3002,http://localhost:5000

   MEDIA_STORAGE_DIR=storage/objects
   ```

3. **Run database migrations:**
   Make sure `database_imsoxycom` exists and your MySQL/MariaDB service is running, then execute:
   ```bash
   npm run db:migrate
   npm run db:migrate:asn
   ```
   *(If provisioning a fresh database, also apply `migration_sql/07_schema_media_objects.sql`, `08_schema_auth_refresh_tokens.sql`, and `09_schema_audit_logs.sql`, or run `node scripts/migrate-media-objects.js`.)*

### Running Locally

- **Development Mode (Hot Reload UI + API Server):**
  Run the backend and Vite dev server in two terminals:
  ```bash
  # Terminal 1: Express API Server (port 5000)
  npm run server

  # Terminal 2: Vite Dev Server (port 3002, proxies /api, /health, /ready, /oxygen_bekasi)
  npm run dev
  ```
  Open `http://localhost:3002` in your browser.

- **Local Production Build Mode:**
  ```bash
  npm run build
  npm start
  ```
  Serves both the built frontend (`dist/`) and the API on `http://localhost:5000`.

---

## Production Deployment (Docker + External MariaDB)

The repository includes a multi-stage [`Dockerfile`](Dockerfile) and [`docker-compose.yml`](docker-compose.yml) configured to run the application container on port `16001:5000` (`TZ=Asia/Jakarta`), connect to an **external MariaDB/MySQL server**, and persist media uploads to `./storage/objects`.

```bash
cp .env.production.example .env
# Edit .env: set DB_HOST, DB_USER, DB_PASSWORD, CORS_ORIGINS, and a random AUTH_TOKEN_SECRET (openssl rand -hex 32)
mkdir -p storage/objects && sudo chown -R 1000:1000 storage
docker compose up -d --build
```

Verify container readiness:
```bash
curl -i http://127.0.0.1:16001/health
curl -i http://127.0.0.1:16001/ready
```

For full first-time deployment, schema/password upgrade commands (`migrate-passwords-argon2id.js`), Cloudflare Tunnel notes, and rollback procedures, see [`docs/PRODUCTION_DEPLOY.md`](docs/PRODUCTION_DEPLOY.md).

---

## API Reference Overview

| Domain | Endpoints / Prefixes | Purpose |
| :--- | :--- | :--- |
| **Health & Realtime** | `GET /health`, `GET /ready`, `GET /api/health`, `GET /api/meta`, `GET /api/meta/stream` | Liveness/DB readiness probes & SSE real-time stream |
| **Auth, Users & Roles** | `POST /api/auth/login`, `/refresh`, `/logout`, `/revoke`, `GET /api/auth/session`, `/api/users`, `/api/roles` | Cookie auth, token rotation/revocation, user & role CRUD |
| **Audit & RBAC** | `GET /api/audit-logs`, `GET /api/rbac/routes` | Sensitive action audit trail & active RBAC route matrix |
| **Gate & Queueing** | `/api/gate`, `GET /api/gate/sequence/today`, `DELETE /api/gate/sequence/:date` | Vehicle check-in/out & atomic daily queue numbering |
| **Unloading & QC** | `/api/unloading` | Unloading timestamps, counts, and QC status |
| **Media & Document Preview** | `/api/media/presign-put`, `/commit`, `/presign-get`, `/api/photos/*`, `/api/documents/surat-jalan`, `/api/documents/pdf/:id` | Presigned local/S3 uploads, gate/unloading photos, and signed PDF previews |
| **Berita Acara (BA)** | `/api/ba-documents` | Discrepancy headers, linked vehicles, and SKU comparison lines |
| **Schedules, ASN & Holidays** | `/api/schedules`, `/api/schedules/asn-status`, `/api/schedules/:scheduleId/asn`, `/api/asn/:asnId`, `GET /api/holidays` | Inbound reservation calendar, ASN upload/preview, and holiday rules |
| **PO / Surat Jalan Templates** | `/api/po-templates`, `GET /api/po-templates/:id/pdf`, `/pdf/verify` | Template management, SKU validation, and server PDF rendering |
| **Master SKU** | `GET /api/master-sku`, `GET /api/master-sku/:id`, `POST /api/master-sku`, `PUT /api/master-sku/:id`, `POST /api/master-sku/batch`, `DELETE /api/master-sku/:id` | Single & chunked batch SKU catalog management with 3-column duplicate filtering |
| **Tickets & Follow-Up** | `/api/queue`, `/api/queue/tickets`, `/api/tickets/:ticketId/*`, `/api/followups` | Ticket queue, discussion room, chat messages, attachments & ticket locks |
| **Notifications, Schema & Sync** | `/api/notifications`, `GET /api/database/schema`, `GET /api/database/tables/:tableName/preview`, `POST /api/sync/firebase-to-mysql` (`410 Gone`) | Activity log feed, MySQL schema inspector & disabled runtime Firebase sync |
| **Legacy Compatibility** | `/oxygen_bekasi/*.json` | Drop-in RTDB-to-MySQL compatibility adapter |

---

## NPM Scripts, Testing & CI/CD

| Script | Description |
| :--- | :--- |
| `npm run dev` | Start Vite development server on port `3002` |
| `npm run server` / `npm start` | Start Express API & static server on port `5000` |
| `npm run lint` | Run syntax and code hygiene checks across 93 JS/MJS/CJS files (`scripts/lint.mjs`) |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) on `src/` |
| `npm run build` | Build production client bundle to `dist/` |
| `npm run db:migrate` | Apply core schema migrations and verify RBAC columns |
| `npm run db:migrate:asn` | Apply `inbound_asn` & schedule status migration |
| `npm run db:backfill-media` | Backfill legacy base64 photos into `media_objects` |
| `npm run db:sync` | Sync operational records from Firebase RTDB to MySQL |
| `npm run db:clean` | Scan and remove QA/test artifacts from the database |
| `npm run test:unit` | Run 75 Node.js unit tests across 12 `.test.mjs` suites (env, logger, health, ASN RBAC, documents/queue, ticket lock, production hardening, load optimization, media photos, BA hygiene, Master SKU persistence & dedup, Feedback Chat sender immutability) |
| `npm test` | Run 7 QA, DB 11, 1,000+ UAT scenario, SQL, and mobile UI/schedule/modal suites |
| `npm run test:ci` | Run `test:unit` followed by `npm test` (no live MySQL required) |
| `npm run ci` | Run the complete local CI check: `lint` -> `typecheck` -> `test:ci` -> `build` |
| `npm run test:mysql` | Run live MySQL integration tests with automatic pre/post test data cleanup |
| `npm run test:all` | Run QA, UAT, and live MySQL integration suites together |

Every push and pull request targeting `main` or `develop` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) on `ubuntu-latest` (Node.js 22), executing **Lint → Typecheck → Test (`npm run test:ci`) → Build** automatically.

---

## Documentation & Repository Hygiene

- **Process Flow Diagrams:** [`docs/Flow_IMS_Oxygen_Commerce.png`](docs/Flow_IMS_Oxygen_Commerce.png) and [`docs/Flow_IMS_Oxygen_Commerce.vsdx`](docs/Flow_IMS_Oxygen_Commerce.vsdx)
- **Production Deployment Runbook:** [`docs/PRODUCTION_DEPLOY.md`](docs/PRODUCTION_DEPLOY.md)
- **Release Notes:** [`docs/RELEASE_NOTES.md`](docs/RELEASE_NOTES.md)
- **Next-Wave Handover Notes:** [`docs/HANDOVER_GELOMBANG_BERIKUTNYA.md`](docs/HANDOVER_GELOMBANG_BERIKUTNYA.md)

**Security & Git Hygiene:** Never hardcode database passwords, API keys, or session secrets in source files. Local `.env*` files (except `.env.example` and `.env.production.example`), `node_modules/`, `dist/`, `storage/`, historical SQL data dumps (`migration_sql/01_*.sql`–`05_*.sql`, `patch_ba.sql`), and local AI workspace scratch folders are excluded by [`.gitignore`](.gitignore).
