# Catatan Rilis — Inbound Management System (IMS)
## Oxygen Commerce Warehouse Bekasi

Dokumen ini merangkum catatan rilis utama untuk **Inbound Management System (IMS)** pada repositori produksi berbasis MySQL (`database_imsoxycom`).

---

## Versi 1.5.8 / Production Hardening
- **Sinkronisasi Fitur Staging ke Produksi:** Penyelarasan modul ASN, pratinjau dokumen Surat Jalan PDF, ruang diskusi & kunci tiket Follow Up, serta pembersihan label staging.
- **Keamanan & Infrastruktur Produksi:**
  - Enkripsi kata sandi Argon2id serta rotasi *refresh token* atomik.
  - Penegakan *RBAC* (`STRICT_RBAC`), pembatasan CORS produksi, `trust proxy` untuk Cloudflare, dan validasi MIME media anti-XSS.
  - Dukungan container Docker produksi (`Dockerfile`, `docker-compose.yml`, `.env.production.example`, dan panduan `docs/PRODUCTION_DEPLOY.md`).

---

## Versi 1.5.7
- **PO & Surat Jalan PDF:** Generator dan modal pratinjau PDF Surat Jalan, penomoran ASN/PO terintegrasi, dan peningkatan modul Feedback Inbound.
- **Mobile UI & Schedule:** Tampilan responsif untuk antarmuka mobile, kalender jadwal inbound, serta modal bottom-sheet.

---

## Versi 1.5.5 (v1.5.5)
- **Status Audit & Kualitas:** 350 Skenario uji terotomasi QA/QC (100% Lulus).
- **Arsitektur Basis Data:** Migrasi menuju basis data relasional MySQL (`database_imsoxycom`) dengan lapisan kompatibilitas operasional.
- **Master SKU Gudang:** Katalog SKU aktif gudang dengan kalkulasi CBM otomatis.
- **Schedule Inbound & Kalender Monitoring:** Reservasi jadwal kedatangan supplier (Daily, Weekly, Monthly), aturan **Cutoff Pukul 20.00 WIB**, larangan jadwal hari berjalan, dan lompatan hari Minggu/Libur Nasional.
- **Standarisasi Status Akurasi:** Penyeragaman status **"Ada di Jadwal"** dan **"Tidak Ada di Jadwal"** di tabel monitoring, kalender, dan tabel jadwal.
