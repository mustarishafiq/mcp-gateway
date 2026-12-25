# MCP Gateway

Tukar mana-mana API HTTP kepada server MCP, supaya sistem yang tiada MCP boleh digunakan dalam Claude, ChatGPT, Cursor dan client MCP lain.

```
Claude / ChatGPT / Cursor  →  MCP Gateway  →  API sistem A, B, C
```

## Pasang dengan Docker

Perlu: server dengan Docker, dan satu subdomain (contoh `mcp.domain-anda.com`) yang menghala ke server itu.

```bash
cp .env.example .env      # isi PUBLIC_URL, ENCRYPTION_KEY dan POSTGRES_PASSWORD
docker compose up -d --build
docker compose logs gateway   # salin kod persediaan
```

Buka `PUBLIC_URL`, masukkan kod persediaan dan cipta akaun admin. Caddy dalam `compose.yml` menguruskan sijil HTTPS. Jika server sudah ada reverse proxy, buang servis `caddy` dan halakan proxy ke port 3000 gateway.

**Simpan salinan `ENCRYPTION_KEY`.** Tanpanya, kredential API dalam database atau backup tidak boleh dibaca semula.

## Guna

1. **Tambah sistem:** beri URL/fail OpenAPI, Swagger atau Postman, tampal satu cURL, atau isi manual.
2. **Pilih endpoint.** Kekalkan sekitar 10–20 yang benar-benar perlu, dan baiki penerangannya. Tool baca terus hidup; tool ubah bermula mati.
3. **Uji** tool dalam dashboard.
4. Buka tab **Sambung**, salin URL MCP dan masukkan ke dalam Claude atau aplikasi lain.
5. Untuk staff: tambah **Pengguna** dan pilih sistem yang boleh digunakan.

## Keselamatan

- Kredential API disimpan dengan AES-256-GCM, tidak dipaparkan semula, dan ditapis daripada jawapan API sebelum sampai ke AI.
- Login client guna OAuth 2.1 dengan PKCE. Setiap token sah untuk satu sistem dan satu pengguna sahaja; akses ditarik balik serta-merta.
- Tool ubah perlukan dua kebenaran: dihidupkan oleh admin, dan pengguna memilih "Baca dan ubah" semasa menyambung.
- Alamat dalaman (LAN, localhost, metadata cloud) disekat. Benarkan hos tertentu melalui `ALLOWED_PRIVATE_HOSTS`.
- Log menyimpan input setiap panggilan selama 90 hari (`LOG_RETENTION_DAYS`). Medan seperti `password` dan `token` ditapis, tetapi data peribadi lain dalam input kekal dalam log.

## Had versi ini

- Kredential API: API key, Bearer token tetap, dan Basic. OAuth ke API third party dan request signature (HMAC) belum disokong.
- Muat naik fail (multipart), GraphQL khusus, SOAP dan WebSocket belum disokong.
- Had kadar disimpan dalam memori, jadi jalankan satu instance gateway sahaja.
- Data sudah diasingkan mengikut syarikat (`workspace_id`), tetapi belum ada pendaftaran syarikat kedua, bil atau reset kata laluan melalui e-mel.

## Pembangunan

```bash
npm install
npm run dev     # baca .env; perlu juga DATABASE_URL
TEST_DATABASE_URL=postgres://.../db_ujian npm test   # AMARAN: mengosongkan database ujian itu
```
