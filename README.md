# Kabarin

Kabar resmi gunung, gempa, dan tanah, langsung ke kamu.

Kabarin adalah aplikasi web progresif (PWA) untuk PC dan ponsel. Pengguna menyimpan lokasi penting (rumah, sekolah anak, rumah orang tua), lalu Kabarin mencocokkan tiap lokasi dengan status gunung api, gempa bumi, dan prakiraan gerakan tanah dari API MAGMA, serta mengirim notifikasi saat data resmi berubah.

> Kabarin bukan kanal peringatan resmi PVMBG. Sumber data: MAGMA Indonesia, PVMBG.

## Permasalahan

Data kebencanaan MAGMA sudah lengkap, tetapi warga masih harus mencari dan menafsirkan sendiri apakah lokasinya terdampak. Kabarin menjawab satu pertanyaan: "Apakah tempat saya aman hari ini?"

## Fitur utama dan cara kerja

- **Kartu lokasi pantauan.** Tiap lokasi menampilkan status gunung api tertinggi dalam radius 100 km, beserta warna level resminya.
- **Peta interaktif** (Leaflet dan OpenStreetMap) yang menampilkan lokasi, gunung api, dan gempa di sekitarnya.
- **Rekomendasi resmi PVMBG ditampilkan apa adanya**, dengan sumber dan waktu terbit. Kabarin tidak mengubah, menafsirkan, atau memprakirakan status.
- **Zona rawan bencana di titik lokasi**: kawasan rawan bencana gunung api, kerentanan gerakan tanah, gempa bumi, dan tsunami.
- **Kajian gempa 7 hari terakhir** dalam radius 300 km dan **tanggapan gerakan tanah 30 hari terakhir** dalam radius 25 km, masing-masing dengan tautan ke laporan lengkap di MAGMA.
- **Notifikasi Web Push anonim.** Tanpa akun dan tanpa login. Server hanya menyimpan langganan push dan titik koordinat, tidak menyimpan nama lokasi.
- **Mode offline.** Service worker menyimpan tampilan aplikasi dan data MAGMA terakhir. Panduan kesiapsiagaan serta nomor darurat tetap bisa dibuka tanpa sinyal. Data yang lebih tua dari 60 menit diberi tanda "mungkin sudah tidak terkini".
- **Tanpa akun.** Lokasi disimpan di `localStorage` perangkat. Pencarian alamat memakai Nominatim (OpenStreetMap) atau GPS perangkat, hanya untuk mendapatkan koordinat.

```
Browser (PWA) ──/api/snapshot──> Server Kabarin ──bearer token──> API MAGMA
     ^                              │  cache tiap 10 menit (var/snapshot.json)
     └──────── Web Push ────────────┘  bandingkan data lama dan baru, lalu kirim notifikasi
```

## Pemanfaatan API MAGMA

Seluruh akses ke API MAGMA hanya terjadi di sisi server (`lib/magma.js`). Secret Key dan token disimpan di variabel lingkungan dan tidak pernah dikirim ke browser.

- Login paling banyak 1 kali per jam. Token disimpan di memori, atau bisa diisi lewat `MAGMA_TOKEN` agar restart tidak perlu login ulang.
- Data diambil setiap `REFRESH_MINUTES` (bawaan 10 menit) dan disimpan di cache. Browser hanya membaca cache tersebut, sehingga jumlah pengguna tidak menambah beban API MAGMA.
- Status (`status`) dan rekomendasi (`recommendation`) diteruskan tanpa diubah.

Endpoint yang dipakai (dokumentasi Postman "MAGMA - OPEN API v2"):

| Endpoint | Untuk |
|---|---|
| `POST /api/login/stakeholder` | Token Bearer. Login sekali, lalu token dipakai ulang (batas 1 login per jam) |
| `GET /api/v2/volcano/var` | Laporan aktivitas (VAR) terbaru tiap gunung api: koordinat, level, **rekomendasi** |
| `GET /api/v2/volcano/list/status-date` | Teks status resmi (mis. "Level III (Siaga)") dan tanggal berlakunya |
| `GET /api/v2/earthquake-tsunami` | Kajian gempa bumi terbaru (gempa dirasakan dan M > 5) |
| `GET /api/v2/ground-movement` | Tanggapan kejadian gerakan tanah terbaru |
| `GET /api/public/geohazard/my-location` | Zona rawan bencana (KRB gunung api, kerentanan gerakan tanah, gempa, tsunami) di titik lokasi pengguna |

Empat endpoint pertama diambil server tiap 10 menit dan disimpan di cache. Zona lokasi diambil saat lokasi ditambahkan, di-cache 24 jam di server dan disimpan di perangkat untuk mode offline. Semua permintaan ke MAGMA dilakukan dari server, sedangkan browser tidak pernah menghubungi MAGMA langsung. Teks rekomendasi dan zona hanya dibersihkan dari tag HTML, isinya tidak diubah.

Tanpa `MAGMA_BASE_URL`, aplikasi memakai `data/sample.json` dan menampilkan label **DATA CONTOH**.

## Teknologi

Node.js 22 (modul `http` bawaan, tanpa framework), HTML/CSS/JavaScript biasa, Service Worker, Web Push (VAPID), Leaflet, OpenStreetMap, dan Nominatim.

## Komponen dan lisensi

| Komponen | Versi | Sumber | Lisensi |
|---|---|---|---|
| Leaflet | 1.9.4 | npm `leaflet` | BSD-2-Clause |
| web-push | 3.6.7 | npm `web-push` | MPL-2.0 |
| Plus Jakarta Sans (Fontsource) | 5.3.1 | npm `@fontsource/plus-jakarta-sans` | OFL-1.1 |
| Node.js | ≥ 22.9 | nodejs.org | MIT |
| Ubin peta OpenStreetMap | layanan | tile.openstreetmap.org | Data ODbL, atribusi wajib |
| Nominatim (pencarian alamat) | layanan | nominatim.openstreetmap.org | Data ODbL, perangkat lunak GPL-2.0 |
| API MAGMA | layanan | magma.esdm.go.id | Sesuai ketentuan PVMBG |

Ubin peta dan Nominatim bisa dijalankan sendiri dari perangkat lunak open source jika PVMBG membutuhkan server sendiri.

Hasil pemindaian dependensi (`npm audit`, 13 Desember 2026): **found 0 vulnerabilities**.

## Instalasi dan menjalankan

```bash
npm install
cp .env.example .env        # isi kredensial MAGMA dan kunci VAPID
npm run vapid               # membuat VAPID_PUBLIC_KEY dan VAPID_PRIVATE_KEY
npm start                   # http://localhost:3000
npm test                    # uji pencocokan lokasi, deteksi perubahan, validasi input
```

Untuk demo daring, jalankan di belakang reverse proxy HTTPS. Web Push dan service worker memang hanya bisa berjalan lewat HTTPS. Contohnya dengan Caddy (Apache-2.0): `caddy reverse-proxy --from kabarin.example.id --to localhost:3000`.

## Keamanan

- Tidak ada kredensial di kode maupun repositori. Lihat `.env.example`, sedangkan `.env` dan `var/` masuk `.gitignore`.
- Satu-satunya masukan ke server adalah langganan push. Ukurannya dibatasi 16 KB, endpoint wajib HTTPS, kunci divalidasi, maksimal 10 lokasi, dan koordinat dicek rentangnya.
- Tidak ada fitur unggah berkas maupun halaman admin.
- Header keamanan: Content-Security-Policy ketat, `nosniff`, `Referrer-Policy`, dan `Permissions-Policy`. Ada juga perlindungan path traversal pada berkas statis.
- Semua teks dari API dan dari pengguna dimasukkan ke halaman sebagai `textContent`, bukan HTML.

## Penggunaan asisten AI

- **Claude (Anthropic)** dipakai untuk merancang prototype tampilan, menulis kode awal server dan PWA, menyusun tes, serta membuat draf dokumentasi ini. Tim telah meninjau, menjalankan, dan bertanggung jawab atas seluruh kode.
