# RereTv — TV Online

Website IPTV dengan Next.js yang rasanya seperti **TV beneran**: buka langsung nonton channel terakhir, ganti channel dengan keyboard, daftar channel dan panduan muncul di atas siaran (juga saat fullscreen). Channel diambil
langsung dari dua playlist M3U yang kamu berikan, diparse di server, lalu diputar lewat
proxy agar bebas CORS, mixed content, dan header khusus (User-Agent/Referer).

## Fitur

- **559 channel / 860 sumber** dari dua playlist M3U **plus gateway resmi FaaeTV**,
  digabung dan dideduplikasi otomatis berdasarkan nama channel.
- Buka app → langsung memutar channel terakhir (disimpan di `localStorage`).
- **Daftar channel** (Enter) dan **Panduan** grid (G) dengan pencarian, favorit, dan daftar per kategori.
- Overlay kontrol kustom: play/jeda, volume (diingat), geser waktu (DVR), tombol LIVE, PiP, fullscreen.
- **HLS** diputar dengan **hls.js** (fallback native HLS untuk Safari).
- **DASH** diputar dengan **Shaka Player**.
- **DRM ClearKey** (`KID:KEY`) langsung dari playlist maupun gateway.
- **DRM Widevine** untuk sumber gateway Vision+ (license URL + header otorisasi
  diproksikan lewat server).
- **Multi-source fallback**: kalau satu sumber gagal, player otomatis mencoba sumber
  berikutnya (HLS → ClearKey → Widevine, sesuai peringkat).
- **Proxy stream bertoken** (`/api/stream`): menambahkan User-Agent/Referer/Origin/
  header tambahan, mengikuti redirect, menulis ulang URL HLS, dan meneruskan
  request lisensi DRM (POST).
- Token HMAC membatasi host tujuan (single-host untuk HLS, sesi multi-host untuk
  DASH) + proteksi SSRF (localhost/IP privat diblokir).
- Desain responsif dengan gaya glassmorphism.

## Kontrol keyboard

| Tombol            | Fungsi                                          |
| ----------------- | ----------------------------------------------- |
| `↑` / `PgUp`      | Channel selanjutnya (CH+)                       |
| `↓` / `PgDn`      | Channel sebelumnya (CH−)                        |
| `0`–`9`           | Ketik nomor channel (Enter = langsung pindah)   |
| `B`               | Kembali ke channel sebelumnya                   |
| `Enter`           | Buka daftar channel                             |
| `G`               | Buka panduan channel (grid)                     |
| `/`               | Cari channel                                    |
| `V` / `*`         | Tandai / hapus favorit                          |
| `←` / `→`         | Volume − / +                                    |
| `Shift` + `←` `→` | Mundur / maju 10 detik (jika stream mendukung)  |
| `M`               | Bisukan                                         |
| `Space` / `K`     | Putar / jeda                                    |
| `F`               | Layar penuh                                     |
| `S`               | Ganti sumber stream                             |
| `I`               | Info channel                                    |
| `R`               | Muat ulang playlist                             |
| `H` / `?`         | Bantuan keyboard                                |
| `Esc`             | Tutup menu                                      |

Di daftar/panduan: panah memilih, `←` `→` (daftar) atau `PgUp` `PgDn` (panduan)
mengganti kategori, `Enter` memutar.

## Menjalankan

```bash
cd faaetv
npm install
cp .env.example .env.local   # opsional, isi PROXY_SECRET
npm run dev
```

Buka `http://localhost:3000`.

Build production:

```bash
npm run build
npm start
```

### Environment

| Variabel               | Wajib | Keterangan                                                              |
| ---------------------- | ----- | ----------------------------------------------------------------------- |
| `PROXY_SECRET`         | tidak | Secret HMAC untuk token proxy. **Wajib diganti saat production.**       |
| `FAAETV_GATEWAY_BASE`  | tidak | Base URL gateway resmi. Default `https://tv.ferarchel-faeetv.web.id`.    |
| `FAAETV_GATEWAY_SECRET`| tidak | Secret HMAC gateway. Default `FaaeTV-Official-2026` (hanya di server).   |

Kalau `PROXY_SECRET` kosong, dipakai secret development. Ganti dengan string acak
panjang sebelum deploy. `FAAETV_GATEWAY_SECRET` tidak pernah dikirim ke browser;
hanya dipakai server untuk menandatangani request ke gateway.

## Arsitektur

```
src/
  app/
    page.tsx                 # Server component: fetch + parse playlist
    api/channels/route.ts    # Data channel publik (tanpa URL stream asli)
    api/source/route.ts      # Membuat URL proxy bertoken untuk 1 sumber
    api/stream/route.ts      # Proxy HLS/DASH + rewrite playlist + DRM key
  components/
    HomeClient.tsx           # Hero, pencarian, kategori, grid, favorit
    ChannelCard.tsx          # Kartu channel
    PlayerModal.tsx          # Modal player + pemilih sumber + fallback
    HlsPlayer.tsx            # hls.js (dynamic import, client-only)
    DashPlayer.tsx           # Shaka Player (dynamic import, DASH/DRM)
  lib/
    m3u.ts                   # Parser M3U toleran (EXTINF, VLC opt, KODIPROP)
    gateway.ts               # Auth HMAC + fetch channel dari gateway resmi
    drm.ts                   # Normalisasi DRM, ClearKey, header lisensi
    channels.ts              # Merge gateway + M3U, kategori, cache 5 menit
    proxy.ts                 # Token HMAC, allowlist host, guard SSRF
    dash.ts                  # Sesi DASH + ClearKey + license URL
```

### Alur stream

1. `page.tsx` memanggil `getChannels()` → fetch kedua playlist **dan gateway resmi**
   (cache 5 menit) → parse → merge berdasarkan nama channel (sumber gateway
   diprioritaskan) → kategori.
2. Client hanya menerima metadata sumber (`type`, `label`, `host`, `drmType`),
   bukan URL asli.
3. Saat channel dibuka, `/api/source` membuat token HMAC berisi host + header
   upstream. Untuk DASH, juga disiapkan `proxyPrefix` sesi multi-host,
   `originalUrl` (URL manifest final setelah redirect), dan `licenseUrl` yang
   sudah diproksikan.
4. `/api/stream` memvalidasi token, memblokir host privat, fetch upstream, lalu:
   - **HLS**: playlist ditulis ulang; semua segmen/key diarahkan kembali ke proxy.
   - **DASH**: manifest/segmen diproksikan lewat request filter Shaka; response
     filter mengembalikan URI manifest ke URL asli agar segmen relatif benar.
   - **DRM ClearKey**: pasangan `KID:KEY` dikirim ke Shaka sebagai `clearKeys`,
     sehingga tidak perlu license server.
   - **DRM Widevine**: request lisensi (POST) diteruskan ke license server
     gateway beserta header otorisasi (mis. Referer Vision+).
5. `DashPlayer` mengaktifkan `parseInbandPsshEnabled` karena banyak MPD Vision+
   hanya menyimpan PSSH di init segment (tanpa `<cenc:pssh>`), dan memaksa
   `preferredKeySystems` sesuai tipe DRM gateway.

## DRM

- **ClearKey** (paling umum di stream Transvision/MPD) didukung penuh: pasangan
  `KID:KEY` dari `#KODIPROP` atau gateway dikirim ke Shaka sebagai `clearKeys`.
- **Widevine** didukung untuk sumber gateway Vision+: `licenseUrl` diproksikan,
  header lisensi (mis. `Referer: https://www.visionplus.id/`) diteruskan, dan
  key system dipaksa ke `com.widevine.alpha`.
- **PlayReady / FairPlay** belum punya license server di playlist ini.

Catatan penting: Chrome/Edge mengirim **service certificate request** 2 byte
(`08 04`) sebelum challenge lisensi sebenarnya. Itu normal. Proxy `/api/stream`
meneruskannya dengan `content-type: application/octet-stream` (dan mengulang bila
gateway membalas 400/5xx sementara), lalu challenge asli diteruskan ke license
server. PSSH Widevine dari init segment juga disuntikkan ke manifest karena MPD
Vision+ tidak menyertakan `<cenc:pssh>`.

Pemutaran Widevine tetap membutuhkan browser dengan **CDM Widevine yang berfungsi**
(Chrome/Edge desktop terbaru, atau Android).

Jika ingin memakai license server lain, cukup isi `servers` di `DashPlayer.tsx`:

```ts
player.configure({
  drm: {
    servers: {
      "com.widevine.alpha": "https://license-server-kamu/widevine",
    },
    preferredKeySystems: ["com.widevine.alpha"],
  },
});
```

## Troubleshooting

- **Channel hitam / gagal**: coba sumber lain di daftar sumber. Banyak stream
  geo-block, token kedaluwarsa, atau hanya aktif pada jam tertentu. Player otomatis
  mencoba sumber berikutnya bila satu gagal.
- **MPD 403 / 503**: sebagian MPD (Transvision, cubmu, qtv) memakai token/device_id
  yang cepat kedaluwarsa atau sedang down. Gateway resmi biasanya memberi sumber
  pengganti.
- **DASH 403 setelah manifest berhasil**: cek `proxyPrefix` di `/api/source`; token
  sesi harus memuat host segmen. Host yang tidak tercantum di MPD akan ditolak.
- **Logo tidak muncul**: sebagian host logo memblokir hotlink; kartu otomatis
  menampilkan inisial channel.
- **DASH ClearKey gagal**: cek console; pastikan MPD memang memakai
  `org.w3.clearkey`, bukan Widevine.
- **Widevine ditolak**: pastikan memakai Chrome/Edge desktop dengan CDM Widevine
  aktif. Request 2 byte (`08 04`) adalah service certificate request yang normal;
  proxy meneruskannya, jadi jangan memblokirnya di level browser/firewall.
- **Deploy Vercel**: route proxy memakai Node runtime dan `maxDuration = 60`.
  Pastikan plan mendukung durasi tersebut untuk stream panjang.

## Catatan legal

Proyek ini hanya player/agregator. Semua stream berasal dari playlist pihak ketiga.
Gunakan hanya untuk konten yang kamu berhak akses di wilayahmu.
