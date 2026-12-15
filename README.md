# 🎙️ ElevenLabs Hub

Dashboard **Text-to-Speech ElevenLabs** dengan **Token Pool + auto-rotate**:

- **Bulk add API key** — paste banyak key sekaligus (satu per baris / koma / file `.txt` & `.json`), duplikat otomatis dilewati, tiap key divalidasi dan kuotanya diambil dari ElevenLabs.
- **Auto-switch token** — kalau kredit satu akun habis (`402 quota`), key invalid (`401`), atau kena rate limit (`429`), request **otomatis diteruskan ke token berikutnya** tanpa kamu klik apa-apa. Semua percobaan tercatat di log & riwayat.
- **Ganti model, bahasa, dan tuning** — Eleven Multilingual v2, Flash v2.5, Turbo, v3, dll (dimuat dari `GET /v1/models`), dropdown bahasa 40+ (memakai `language_code`, kecuali Multilingual v2 yang auto-deteksi dari teks), sliders Stability / Similarity / Style / Speed / Speaker Boost, preset, seed, text normalization, dan format output MP3/WAV/PCM/Opus.
- **Mode Batch** — teks panjang dipecah per kalimat jadi potongan ≤ batas karakter, di-generate berurutan, tiap potongan boleh beda token. Cocok untuk narasi panjang melebihi sisa kredit satu akun.
- **Voice picker** — semua suara dari akun kamu (`GET /v1/voices`), bisa dicari (nama/bahasa/aksen/gender), ada tombol preview audio.
- **Riwayat** — metadata di localStorage, audio di IndexedDB browser: bisa diputar ulang & didownload kapan saja, lengkap dengan info token mana yang dipakai dan apakah terjadi rotasi.
- **Monitoring kuota** — sisa karakter per token, progress bar, tier, tanggal reset, statistik request per token.
- **Login password** — seluruh dashboard & API dilindungi password (default awal `123456`, ganti dari halaman **Pengaturan**). Hash scrypt, sesi cookie httpOnly 7 hari, kunci 60 detik sesudah 5x login gagal.
- **UI multi-halaman** — sidebar di desktop / bottom-nav di HP: **Generate TTS**, **Token Pool**, **Riwayat**, **Aktivitas**, **Pengaturan** (`#/generate`, `#/tokens`, dst). Tiap halaman terkelompok per seksi bernomor, bukan menumpuk dalam satu halaman.

## Cara menjalankan

Butuh [Node.js](https://nodejs.org) 18+.

```bash
cd elevenlabs-hub
npm run install:all     # install dependency root (server) + client, sekali saja
npm run dev             # jalanin backend (:3001) + frontend (:5173) sekaligus
```

Lalu buka **http://localhost:5173** → login dengan password default **`123456`** → halaman **Token Pool** → **Bulk Add** → paste API key ElevenLabs kamu (ambil di elevenlabs.io → Settings → API Keys) → *Tambah ke Pool & Validasi*.

> ⚠️ **Segera ganti password default** di halaman **Pengaturan → Keamanan — Password Login** (password saat ini `123456`, lalu password baru minimal 6 karakter). Dashboard akan terus menampilkan peringatan selama password masih default.

### Production (sekali build, satu port)

```bash
npm run build           # build frontend ke client/dist
npm start               # backend menyajikan frontend di http://localhost:3001
```

### Deploy ke Vercel

Sudah terkonfigurasi lewat `vercel.json` + `api/index.js` (Express yang sama
berjalan sebagai serverless function, region `sin1`, frontend statis dari
`client/dist`). Karena filesystem serverless tidak persisten, store (token
pool, password login, sesi, log) otomatis disimpan sebagai satu JSON di
**Vercel Blob privat** (`elevenlabs-hub/store.json`) bila env
`BLOB_READ_WRITE_TOKEN` ada — lokal tetap memakai `data/tokens.json`.

```bash
vercel link --project elevenlabs-hub --scope <scope-kamu>
vercel blob create-store elevenlabs-hub-store --access private --region sin1 --yes
vercel deploy --prod --yes
```

Login pertama tetap password default **`123456`** — langsung ganti dari
halaman Pengaturan, apalagi karena URL Vercel bisa diakses publik.

## Strategi rotasi token

Diatur di panel Token Pool, tersimpan di server:

| Strategi | Perilaku |
|---|---|
| **Sequential** (default) | Pakai satu token terus sampai habis/error, baru pindah ke token berikutnya sesuai urutan pool. |
| **Round-robin** | Setiap request sukses, token berikutnya yang dipakai. Beban tersebar rata. |
| **Most remaining** | Selalu mulai dari token dengan sisa karakter terbesar. |

Perilaku pintar lainnya di backend (`server/index.js`):

- Token yang **saldonya diketahui lebih kecil dari panjang teks** dilewati sejak awal — tidak membuang request.
- Error `402/quota_exceeded`, `401 invalid_api_key`, `429`, `403`, dan `max_characters_per_request_exceeded` memicu rotasi ke token berikutnya.
- Error validasi (`400/422`, mis. voice tidak ditemukan) **tidak** memicu rotasi dan langsung ditampilkan.
- Token `429` di-cooldown 60 detik; token `exhausted` bisa dites ulang kapan pun pakai tombol test (masker FlaskConical) setelah reset.
- Urutan pool bisa digeser dengan tombol ↑ ↓ — itu urutan prioritas untuk sequential & round-robin.

## Model & bahasa — catatan penting

- **eleven_multilingual_v2**: 29 bahasa, bahasa **terdeteksi otomatis dari teks**. Parameter `language_code` sengaja tidak dikirim untuk model ini (API mengabaikannya).
- **eleven_flash_v2_5 / eleven_turbo_v2_5 / eleven_v3**: mendukung `language_code` (ISO 639-1) untuk memaksa bahasa — dropdown Bahasa di hub mengirimnya. Daftar bahasa dimuat dari `GET /v1/models` sesuai model terpilih bila tersedia.
- **eleven_v3**: mendukung audio tags di teks seperti `[laughs]`, `[whispers]`, `[excited]`.
- Format **MP3 192kbps** butuh tier Creator+, **WAV/PCM 44.1kHz** butuh Pro+ — kalau tokenmu tier bawah, ElevenLabs akan menolak format itu (error ditampilkan apa adanya).

## Tuning suara

- Toggle **Tuning khusus** ON: slider Stability, Similarity Boost, Style, Speed, Speaker Boost dikirim sebagai `voice_settings` per request (override).
- Toggle OFF: suara memakai tuning bawaan yang tersimpan di ElevenLabs.
- Preset: Natural, Narasi Stabil, Ekspresif, Cerita Anak, Podcast/Santai, Iklan/Promo. Menggeser slider manual akan menonaktifkan preset aktif.
- **Seed**: angka 0–4294967295; seed + parameter sama menghasilkan audio yang kurang-lebih sama.

## Struktur proyek

```
elevenlabs-hub/
├── server/
│   └── index.js            # Express: token pool, rotasi, proxy TTS/voices/models
├── client/
│   ├── index.html
│   ├── vite.config.ts      # dev proxy /api -> :3001
│   └── src/
│       ├── App.tsx         # layout, statistik, log, riwayat
│       ├── api.ts          # client API (tokens, voices, models, generate)
│       ├── constants.ts    # model fallback, bahasa, format, preset, contoh teks
│       ├── types.ts
│       ├── idb.ts          # IndexedDB untuk blob audio riwayat
│       ├── index.css       # tema gelap studio
│       └── components/
│           ├── Generator.tsx   # teks, voice picker, model/bahasa, tuning, batch
│           ├── TokenPool.tsx   # bulk add, kuota, strategi, urutan pool
│           ├── Login.tsx       # halaman login password
│           ├── SettingsPage.tsx# ganti password, sesi & server, cara auto-rotate
│           ├── Player.tsx      # audio player + waveform + seek + kecepatan
│           ├── History.tsx     # riwayat hasil generate
│           └── ui.tsx          # slider, switch, badge status
├── data/
│   └── tokens.json         # ⚠️ dibuat otomatis — berisi API key kamu (lokal)
├── package.json            # script: dev, dev:server, dev:client, build, start
└── .env.example            # PORT, ELEVENLABS_BASE_URL
```

## Endpoint backend

Semua endpoint `/api/*` **wajib login** (cookie sesi), kecuali `POST /api/auth/login`, `GET /api/auth/me`, dan `GET /api/health` (tanpa sesi hanya menjawab `{ ok: true }`).

| Endpoint | Fungsi |
|---|---|
| `POST /api/auth/login` · `POST /api/auth/logout` | Login (password default awal `123456`) & logout |
| `GET /api/auth/me` | Status sesi + apakah password masih default |
| `POST /api/auth/change-password` | Ganti password (butuh password saat ini; semua sesi lain dikeluarkan) |
| `GET /api/tokens` | Daftar token (key selalu di-mask) |
| `POST /api/tokens/bulk` | Bulk add + validasi kuota tiap key |
| `POST /api/tokens` | Tambah satu token |
| `PATCH /api/tokens/:id` | Aktif/nonaktif, label, reaktivasi |
| `DELETE /api/tokens/:id` | Hapus token |
| `POST /api/tokens/:id/test` | Test 1 token + refresh kuota |
| `POST /api/tokens/refresh-all` | Refresh kuota semua token |
| `POST /api/tokens/reorder` | Ubah urutan pool |
| `GET /api/tokens/export` | Backup semua key (konfirmasi di UI) |
| `GET /api/settings` · `PUT /api/settings` | Strategi rotasi & token aktif |
| `GET /api/voices` · `GET /api/models` | Proxy ElevenLabs (dengan rotasi bila token aktif bermasalah) |
| `POST /api/tts` | Generate dengan auto-rotate, mengembalikan audio + header `X-Attempts`, `X-Token-Masked` |
| `GET /api/logs` · `GET /api/health` | Log server & status |
| `GET /api/bootstrap` · `GET /api/catalog` | Muat awal dashboard & voices+models dalam satu panggilan |
| `GET/POST /api/api-tokens` (+ `/:id/revoke`, `/:id/activate`, `/:id/regenerate`, `DELETE /:id`) | Kelola token sistem /v1 (sesudah login; nilai bisa dicopy kapan pun) |
| `ALL /api/elevenlabs/v1/*` · `ALL /api/elevenlabs/v2/*` | Wrap semua API ElevenLabs untuk dashboard (sesi login) |

## Endpoint /v1 sendiri + wrap semua API ElevenLabs

Proyek ini punya endpoint API sendiri dengan **token sistem**:

- Token **Default** dibuat otomatis saat store pertama kali dibuat (deploy baru).
- Copy / buat baru / revoke / aktifkan lagi / generate ulang / hapus dari halaman
  **Pengaturan → Token Sistem — Endpoint /v1** sesudah login. Copy bisa kapan pun,
  tidak hanya saat pertama dibuat.
- Auth: `Authorization: Bearer <token-sistem>` atau header `x-api-key: <token-sistem>`.

```bash
curl -X POST https://<domain-kamu>/v1/text-to-speech/<voiceId> \
  -H "Authorization: Bearer elh_..." \
  -H "Content-Type: application/json" \
  -d '{"text":"Halo dunia","model_id":"eleven_multilingual_v2"}' \
  --output hasil.mp3
```

Endpoint khusus proyek ini: `POST /v1/text-to-speech/:voiceId`,
`POST /v1/text-to-speech`, `POST /v1/tts`, `GET /v1/voices`, `GET /v1/models`,
`GET /v1/user`, `GET /v1/user/subscription`, `GET /v1/pool`, `GET /v1/health`,
dan `GET /v1` (daftar endpoint).

Selain itu **semua endpoint ElevenLabs di-wrap**: `ALL /v1/<path ElevenLabs>`
dan `ALL /v2/<path ElevenLabs>` diteruskan apa adanya (method, query, body
JSON/multipart/binary, respons) ke `api.elevenlabs.io`, dengan `xi-api-key`
diisi dari token pool dan **auto-rotate** bila token invalid / kredit habis /
rate-limit. Jadi fitur seperti speech-to-text (`POST /v1/speech-to-text`),
voice cloning (`POST /v1/voices/add`), history, dubbing, projects,
sound-generation, dsb. bisa dipakai lewat proyek ini dengan token sistem yang
sama. Batas: endpoint websocket streaming tidak bisa lewat HTTP function, dan
di Vercel body request maksimal ±4,5 MB.

## Keamanan

- API key ElevenLabs **hanya tersimpan di server** (lokal `data/tokens.json` mode file `600`; di Vercel Blob privat) dan tidak pernah dikirim ke browser (browser hanya menerima versi ter-mask `sk_…abcd`). Token sistem /v1 adalah pengecualian yang disengaja: nilainya ditampilkan di Pengaturan sesudah login supaya bisa dicopy — perlakukan seperti password, revoke/generate ulang bila bocor.
- Seluruh dashboard & API dilindungi **password login** (hash scrypt di `data/tokens.json`, sesi cookie httpOnly + SameSite=Lax 7 hari, rate-limit login). Password default awal `123456` — **wajib diganti** dari halaman Pengaturan sebelum dashboard dibuka dari jaringan lain / tunnel.
- File backup export berisi key lengkap — simpan di tempat aman, jangan di-commit / di-share.
- `data/tokens.json` sudah masuk `.gitignore`.

## Troubleshooting

| Gejala | Penyebab & solusi |
|---|---|
| “Server offline” di hub | Backend belum jalan → jalankan `npm run dev` (atau `npm start` setelah build) dari folder proyek. |
| Semua token invalid | Cek key tidak terpotong/tercampur spasi; ambil ulang dari dashboard ElevenLabs. Pakai tombol test untuk memastikan. |
| “Kredit semua token habis…” | Sisa karakter semua akun < panjang teks. Tambah token baru, tunggu reset kuota, atau pakai **mode Batch** dengan potongan lebih kecil. |
| Generate gagal HTTP 400/404 | Voice tidak tersedia di akun token aktif, atau format butuh tier lebih tinggi. Coba voice/model/format lain (MP3 128kbps paling aman). |
| HTTP 429 terus | Token kena rate limit concurrency plan. Tunggu ±60 detik (sudah ada cooldown otomatis) atau tambah token. |
| Daftar suara hanya “demo” | Belum ada token aktif — tambah token, lalu klik *Muat ulang suara*. |
| Lupa password login | Hentikan server, hapus bagian `auth` dari `data/tokens.json`, jalankan lagi — password kembali ke default awal `123456` (atau `HUB_DEFAULT_PASSWORD` bila diset). |

## Roadmap ide lanjutan

- Gabung hasil batch jadi satu file (decode MP3 → WAV di browser).
- Jadwal refresh kuota otomatis & notifikasi token sekarat.
- Pronunciation dictionary & audio effects dari catalog ElevenLabs.
