# Panduan Deployment Produksi (Ubuntu Homeserver + Docker + Cloudflare)

Dokumen ini menjelaskan langkah deploy aplikasi **Oxygen Commerce IMS** ke lingkungan produksi pada Ubuntu homeserver dengan container Docker yang terhubung ke MariaDB `database_imsoxycom`.

---

## 1. Prasyarat di Ubuntu Homeserver

- Docker Engine dan Docker Compose plugin aktif.
- Container MariaDB `database_imsoxycom` sudah berjalan dan dapat diakses pada port `3306` via `host.docker.internal` atau IP Tailscale `100.103.198.89`.
- Reverse proxy (Cloudflare Tunnel / Nginx / Caddy) meneruskan domain `https://ims.oxycom.web.id` ke `http://127.0.0.1:16001`.

---

## 2. Langkah Deploy Pertama Kali & Update Rilis

1. Masuk ke folder proyek pada Ubuntu homeserver, lalu tarik kode terbaru:
   ```bash
   cd /path/to/imsoxy-mysql
   git pull origin main
   ```

2. Buat file `.env` produksi dari template bila belum ada:
   ```bash
   cp .env.production.example .env
   ```

3. Isi rahasia token acak minimal 64 karakter pada `.env`:
   ```bash
   openssl rand -hex 32
   ```
   Tempel hasil tersebut ke `AUTH_TOKEN_SECRET=` dan isi `DB_PASSWORD=` dengan sandi database yang aktif.

4. Siapkan folder penyimpanan media agar dapat ditulis oleh pengguna container (`node` UID `1000`):
   ```bash
   mkdir -p storage/objects
   sudo chown -R 1000:1000 storage
   ```

5. Jalankan migrasi skema idempoten dan upgrade sandi Argon2id (wajib pada rilis pertama v1.5.8):
   ```bash
   docker compose build
   docker compose run --rm app node scripts/migrate-media-objects.js
   docker compose run --rm app npm run db:migrate:asn
   docker compose run --rm app node scripts/migrate-passwords-argon2id.js
   ```
   *(Jalankan juga DDL `08_schema_auth_refresh_tokens.sql` dan `09_schema_audit_logs.sql` bila belum ada di database.)*

6. Jalankan container produksi di latar belakang:
   ```bash
   docker compose up -d --build
   ```

---

## 3. Verifikasi Kesehatan Setelah Deploy

1. Periksa status container hingga `healthy`:
   ```bash
   docker compose ps
   docker compose logs --tail=50 app
   ```

2. Uji endpoint lokal dan domain publik:
   ```bash
   curl -i http://127.0.0.1:16001/health
   curl -i http://127.0.0.1:16001/ready
   curl -i https://ims.oxycom.web.id/ready
   ```

3. Pastikan respons `/ready` mengembalikan HTTP `200` dengan `status: "ready"` dan header `X-Powered-By` tidak muncul.

---

## 4. Rollback Cepat Jika Terjadi Kendala

1. Kembalikan kode ke commit stabil sebelumnya:
   ```bash
   git log --oneline -n 5
   git checkout <commit-hash-sebelumnya>
   docker compose up -d --build
   ```
2. Jika ingin kembali ke `main` setelah perbaikan siap:
   ```bash
   git checkout main
   git pull origin main
   docker compose up -d --build
   ```
