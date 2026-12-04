# Oxygen Commerce IMS — Inbound Management System (MySQL Edition)

![Version](https://img.shields.io/badge/version-1.5.7-0077d8?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-ESM-339933?style=flat-square&logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4.21-000000?style=flat-square&logo=express&logoColor=white)
![MySQL / MariaDB](https://img.shields.io/badge/MySQL%20%2F%20MariaDB-database__imsoxycom-4479A1?style=flat-square&logo=mysql&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4.3-06B6D4?style=flat-square&logo=tailwind-css&logoColor=white)

**Oxygen Commerce IMS (Inbound Management System)** adalah aplikasi manajemen operasional *inbound* gudang untuk **Oxygen Commerce Warehouse Bekasi**. Sistem ini mengelola seluruh alur kedatangan armada secara *end-to-end*—mulai dari penjadwalan *inbound* seller, pencatatan *gate-in* & *gate-out*, nomor antrian harian, proses bongkar & *Quality Control* (QC), pembuatan Berita Acara (BA), pengelolaan Template PO / Surat Jalan, Master SKU, tiket *Follow-Up* kendala seller beserta *chat* umpan balik, hingga pemantauan performa SLA secara *realtime* melalui **Server-Sent Events (SSE)** yang terhubung ke database **MySQL / MariaDB**.

---

## Daftar Isi

- [Fitur Utama](#fitur-utama)
- [Tech Stack & Arsitektur](#tech-stack--arsitektur)
- [Struktur Direktori](#struktur-direktori)
- [Skema Database MySQL (19 Tabel)](#skema-database-mysql-19-tabel)
- [Prasyarat & Instalasi](#prasyarat--instalasi)
- [Menjalankan Aplikasi](#menjalankan-aplikasi)
- [Ringkasan Endpoint API](#ringkasan-endpoint-api)
- [Skrip NPM & Pengujian](#skrip-npm--pengujian)
- [Keamanan & File Terkecuali (`.gitignore`)](#keamanan--file-terkecuali-gitignore)

---

## Fitur Utama

1. **Monitoring Inbound & Dashboard SLA Realtime**
   - Pemantauan metrik SLA secara langsung: **SLA Antrian**, **SLA Bongkar**, **SLA Armada**, dan **SLA FU Seller**.
   - Visualisasi data menggunakan **Chart.js** (*Pie Chart* & *Bar Chart*), *Live Ticker*, serta tabel monitoring yang diperbarui otomatis melalui SSE (`/api/meta/stream`).

2. **Schedule Inbound Seller**
   - Tampilan kalender dan tabel jadwal kedatangan *inbound* seller.
   - Terintegrasi dengan endpoint hari libur nasional Indonesia (`/api/holidays`) serta kontrol hak akses *extended edit* & *superuser* untuk pengelolaan jadwal.

3. **Input Antrian & Gate-In / Gate-Out**
   - Pencatatan kedatangan armada di *gate* beserta nomor urut antrian harian otomatis (`/api/gate/sequence/today`).
   - Penyimpanan foto dokumentasi *gate* (`inbound_photos_gate`).

4. **Proses Bongkar (Unloading & QC)**
   - Pemantauan progres pembongkaran armada dan hasil QC (`inbound_unloading`).
   - Dokumentasi foto proses bongkar (`inbound_photos_unloading`) serta unggah dokumen PDF Surat Jalan / PO / DO dengan batas payload hingga **60 MB**.

5. **Berita Acara (BA) Inbound**
   - Pencatatan header Berita Acara, daftar armada terkait (`ba_document_armada`), dan detail baris barang (`ba_document_lines`).
   - Mendukung pembuatan dan ekspor dokumen PDF langsung di sisi klien menggunakan **jsPDF** & **jsPDF-AutoTable**.

6. **Surat Jalan / Template PO (DB 12)**
   - Manajemen template PO dan item Surat Jalan (`inbound_po_templates` & `inbound_po_template_items`).
   - Mendukung input manual, *bulk upload* dari file Excel menggunakan **SheetJS (`xlsx`)**, edit/hapus, dan unduh PDF.

7. **Master SKU Gudang**
   - Pengelolaan data induk SKU gudang (`master_sku`) termasuk operasi simpan satuan maupun *batch import*.

8. **Follow-Up Kendala Seller & Feedback Inbound Chat (DB 11)**
   - Pelacakan kendala seller berbasis tiket per SKU (`inbound_followups` & `inbound_followup_submissions`).
   - Dilengkapi riwayat pesan *chat* umpan balik (`messages_json`), lampiran foto kendala, serta alur buka/tutup tiket berdasarkan peran pengguna.

9. **Manajemen User, Role & RBAC Granular**
   - Pengaturan pengguna (`users`) dan peran (`roles`) dengan kontrol akses terperinci (termasuk izin tampilan & aksi per modul, kalender/tabel jadwal, komponen dashboard SLA, Create PO, dan Feedback Chat).
   - Autentikasi menggunakan hashing kata sandi `scrypt`, token sesi (`Authorization: Bearer` / `X-IMS-Token`), pembatasan percobaan login (*rate limiter*), dan *security headers*.

10. **ERD Explorer, Notifikasi Aktivitas & Kompatibilitas Multi-DB**
    - Fitur inspeksi skema database MySQL dan pratinjau isi tabel langsung dari aplikasi (`/api/database/schema`).
    - Log notifikasi aktivitas operasional (`activity_notifications`).
    - Router kompatibilitas `/oxygen_bekasi/*.json` untuk menjembatani pola endpoint bergaya Firebase RTDB langsung ke MySQL dengan transaksi ACID, plus utilitas sinkronisasi Firebase RTDB ke MySQL.

---

## Tech Stack & Arsitektur

| Lapisan | Teknologi |
| :--- | :--- |
| **Frontend** | HTML5, JavaScript, Vite (`v8.3`), Tailwind CSS (`v4.3` & CDN), Chart.js, jsPDF + AutoTable, SheetJS (`xlsx`), Lucide Icons, Font Awesome, Material Symbols |
| **Backend** | Node.js (ESM), Express (`v4.21`), CORS, `dotenv`, Server-Sent Events (`sseHub`) |
| **Database** | MySQL / MariaDB (`mysql2/promise`, `InnoDB`, `utf8mb4`, `dateStrings: true` untuk menjaga format waktu WIB) |
| **Dev Proxy** | Vite Dev Server di port `3002` mem-proxy `/api` dan `/oxygen_bekasi` ke Express API Server di port `5000` |

---

## Struktur Direktori

```text
IMS SQL/
├── index.html                  # Halaman utama aplikasi Oxygen Commerce IMS (UI & modul operasional)
├── vite.config.ts              # Konfigurasi Vite (port 3002 & proxy API ke port 5000)
├── package.json                # Daftar dependensi dan skrip NPM
├── firebase.json               # Konfigurasi Firebase Hosting (opsional)
├── public/                     # Aset statis frontend (styles.css, boot-session.js, logo)
├── server/
│   ├── server.js               # Entry point Express API Server (port 5000) & static server produksi
│   ├── config/
│   │   └── database.js         # Connection pool MySQL/MariaDB, health check, & helper transaksi
│   ├── controllers/            # Logika controller untuk tiap domain modul
│   ├── middleware/
│   │   └── securityMiddleware.js # Security headers, validasi token sesi, & login rate limiter
│   ├── routes/
│   │   ├── api.js              # Endpoint REST API modern (/api/*)
│   │   └── compat.js           # Router kompatibilitas Firebase RTDB -> MySQL (/oxygen_bekasi/*.json)
│   ├── sse/                    # Hub Server-Sent Events (realtime update antar klien)
│   └── utils/                  # Utilitas keamanan autentikasi (scrypt & token sesi)
├── migration_sql/              # Skema SQL migrasi database MySQL/MariaDB
├── scripts/
│   ├── migrate-v157-db12.js    # Skrip migrasi DDL & verifikasi 19 tabel + kolom RBAC
│   ├── scan-and-clean-test-data.mjs # Pembersih data pengujian/QA
│   └── sync-firebase-to-mysql.js    # Skrip sinkronisasi data Firebase ke MySQL
└── tests/                      # Pengujian QA, DB, UAT (1000 skenario), UI mobile, & integrasi MySQL
```

---

## Skema Database MySQL (19 Tabel)

Database default bernama `database_imsoxycom` dengan 19 tabel utama:

- **Autentikasi & Sistem:** `users`, `roles`, `system_meta_sync`, `activity_notifications`
- **Antrian, Gate & Bongkar:** `daily_queue_sequence`, `inbound_gate`, `inbound_unloading`
- **Media & Dokumen PDF:** `inbound_photos_gate`, `inbound_photos_unloading`, `inbound_pdf_documents`
- **Berita Acara (BA):** `ba_documents`, `ba_document_armada`, `ba_document_lines`
- **Jadwal & Template PO / Surat Jalan:** `inbound_schedules`, `inbound_po_templates`, `inbound_po_template_items`
- **Master Data & Follow-Up:** `master_sku`, `inbound_followups`, `inbound_followup_submissions`

---

## Prasyarat & Instalasi

### Prasyarat
- **Node.js** (disarankan v18 LTS atau v22+) dan `npm`
- **MySQL** atau **MariaDB** (misalnya melalui XAMPP atau MariaDB Server)

### Langkah Instalasi

1. **Clone repository dan masuk ke direktori proyek:**
   ```bash
   git clone https://github.com/delvagestio/imsoxy-mysql.git
   cd imsoxy-mysql
   ```

2. **Install dependensi:**
   ```bash
   npm install
   ```

3. **Buat file `.env` di root proyek:**
   Salin konfigurasi berikut ke file `.env` dan sesuaikan dengan kredensial MySQL lokal/server Anda:
   ```env
   # INBOUND MANAGEMENT SYSTEM (IMS) - OXYGEN COMMERCE WAREHOUSE BEKASI
   PORT=5000
   NODE_ENV=development

   # Database MySQL Configuration
   DB_HOST=127.0.0.1
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=
   DB_NAME=database_imsoxycom

   # Connection Pool & Max Payload
   DB_CONNECTION_LIMIT=20
   MAX_ALLOWED_PACKET=104857600
   ```

4. **Pastikan service MySQL/MariaDB aktif, lalu jalankan migrasi database:**
   ```bash
   npm run db:migrate
   ```

---

## Menjalankan Aplikasi

### Mode Development
Jalankan backend API server dan frontend Vite dev server pada dua terminal terpisah:

- **Terminal 1 — Backend API Server (Port `5000`):**
  ```bash
  npm run server
  ```
- **Terminal 2 — Frontend Vite Dev Server (Port `3002`):**
  ```bash
  npm run dev
  ```

Akses aplikasi melalui browser di:
- **Frontend Web App:** `http://localhost:3002`
- **API Health Check:** `http://localhost:5000/api/health`
- **Realtime SSE Stream:** `http://localhost:5000/api/meta/stream`

### Mode Production
Build aset frontend ke folder `dist/` lalu jalankan server Express untuk melayani API sekaligus file statis:
```bash
npm run build
npm start
```
Aplikasi dan API akan berjalan di port `5000` (`http://localhost:5000`).

---

## Ringkasan Endpoint API

| Grup | Prefix / Endpoint Utama | Keterangan |
| :--- | :--- | :--- |
| **Health & Realtime** | `GET /api/health`, `GET /api/meta`, `GET /api/meta/stream` | Status server/DB & sinkronisasi SSE realtime |
| **Auth, User & Role** | `POST /api/auth/login`, `/api/users`, `/api/roles` | Login, manajemen akun, dan matriks izin RBAC |
| **Gate & Antrian** | `/api/gate`, `GET /api/gate/sequence/today` | Data kedatangan armada & nomor urut harian |
| **Proses Bongkar** | `/api/unloading` | Progres pembongkaran & QC |
| **Foto & PDF** | `/api/photos/gate/:id`, `/api/photos/unloading/:id`, `/api/documents/pdf/:id` | Penyimpanan foto gate/unloading & dokumen PDF |
| **Berita Acara** | `/api/ba-documents` | Dokumen Berita Acara, armada, dan baris item |
| **Jadwal Inbound** | `/api/schedules`, `GET /api/holidays` | Jadwal inbound seller & kalender libur nasional |
| **Template PO / SJ** | `/api/po-templates` | Pengelolaan template PO dan item Surat Jalan |
| **Master SKU** | `/api/master-sku`, `POST /api/master-sku/batch` | Data induk SKU gudang (satuan & batch) |
| **Follow-Up Seller** | `/api/followups`, `/tickets`, `/messages`, `/photos` | Tiket kendala seller, chat feedback, & foto |
| **Notifikasi** | `/api/notifications` | Log notifikasi aktivitas sistem |
| **Database & Sync** | `GET /api/database/schema`, `POST /api/sync/firebase-to-mysql` | Eksplorasi skema/ERD MySQL & sinkronisasi data |
| **Kompatibilitas** | `/oxygen_bekasi/*.json` | Layer kompatibilitas endpoint RTDB ke MySQL |

---

## Skrip NPM & Pengujian

| Perintah | Fungsi |
| :--- | :--- |
| `npm run dev` | Menjalankan Vite dev server di port `3002` |
| `npm run server` / `npm start` | Menjalankan Express backend API server di port `5000` |
| `npm run build` | Mem-build aplikasi frontend ke folder `dist/` |
| `npm run db:migrate` | Menjalankan skrip migrasi & verifikasi tabel/kolom MySQL |
| `npm run db:sync` | Sinkronisasi data dari Firebase ke MySQL |
| `npm run db:clean` | Memindai dan membersihkan data pengujian QA dari database |
| `npm test` | Menjalankan rangkaian QA audit, DB, UAT, SQL, & UI mobile tests |
| `npm run test:mysql` | Menjalankan pengujian integrasi MySQL (disertai cleanup pre/post test) |
| `npm run test:uat` | Menjalankan 1000 skenario UAT |
| `npm run test:all` | Menjalankan seluruh suite QA, UAT, dan integrasi MySQL |

---

## Keamanan & File Terkecuali (`.gitignore`)

- File `.env*`, `node_modules/`, `dist/`, `build/`, `.firebase/`, `*.log`, serta file dump SQL historis (`migration_sql/01_*.sql` s.d. `05_*.sql` dan `patch_ba.sql`) telah dikecualikan oleh `.gitignore` agar kredensial lokal dan dump data sensitif tidak ikut ter-push ke GitHub.
- Jangan pernah menuliskan password database, token, atau API key secara langsung di dalam kode sumber (*hardcode*). Gunakan selalu file `.env` di lingkungan masing-masing.
