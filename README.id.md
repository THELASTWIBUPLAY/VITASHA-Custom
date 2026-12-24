# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.2.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.2.0` Alpha)**
> Proyek ini masih berada pada tahap pengembangan aktif. Fitur, skema, dan alur kerja dapat berubah sewaktu-waktu.

> **Disclaimer:**
> This mod is designed to work on a **NON-OFFICIAL** port of GTA VI on PC.
> It may be unstable or not work properly.
>
> This mod contains:
> – No files belonging to Rockstar Games
> – No port or files required for a port
> – No bypassing of anti-piracy protections

---

## Ringkasan

Studio desain stiker/livery berbasis web dan pipeline importer mod untuk **GTA VI Xbox Series build `1.0.2.1`** (**VODKA** / **larp** melalui `vicerpf` & `vicerpf-modloader`), khusus mode **offline story**.

### Pembaruan di `v0.2.0`
- **Dukungan `TEXCOORD_2` (`UV2`) Asli:** Pipeline pembacaan dan patching `UV2` langsung dari `.zft` ke `.glb` sehingga tampilan 3D & 2D cocok 1:1 dengan in-game.
- **Kategori & Pencarian Mobil:** Filter daftar mobil berdasarkan kategori arsip game (`Sedan`, `Compact`, `Sport`, `Muscle`, `Coupe`, `SUV`, `Off-Road`, dll.) serta pencarian nama/ID mobil.
- **Warna Cat Dasar Mobil & Mask Transparan Otomatis:** Ganti warna cat dasar mobil secara langsung di preview 2D/3D di balik stiker transparan, dan konversi otomatis `mask.png` Studio (`0..255`) ke mask livery GTA VI (`R = 128..255`) agar warna cat asli mobil tidak tertutup background.
- **Penghapus Background Offline (`BYOK AI Local Vault`):** Fitur *flood-fill* gratis langsung di browser (tanpa API key) untuk membersihkan background solid pada layer stiker yang dipilih, dilengkapi preset prompt itasha.
- **Install 1-Klik ke Folder `mods` (`vicerpf`):** Mengemas tekstur diffuse + mask pasangan ke layer `VODKA` / `larp` lewat `vicerpf mod init` + `vicerpf mod install` tanpa menyentuh file instalasi game asli.

---

## Prasyarat & Batasan Saat Ini (WIP)

- **Membutuhkan [`vicerpf`](https://github.com/0x000NULL/vicerpf):** Kamu wajib memiliki `vicerpf` terpasang secara lokal untuk:
  1. **Mengekstrak & memuat aset kendaraan** (`.zft` → `.glb` + template `UV2`) ke `studio/public/local_vehicles/`, dan
  2. **Mengemas (pack) & memasang mod hasil bake** ke folder `mods` milik `VODKA` / `larp` (`vicerpf mod init` + `vicerpf mod install`).
- **Pipeline Bake & Pack Masih *Raw* (WIP):** Pemetaan sudah bisa masuk dan ter-render di dalam game, tetapi alur bake/pack masih tahap awal — saat ini masih mengganti tekstur livery yang ada berdasarkan 16-hex target hash (otomatis untuk `sultan`, `elegy`, dan `akane`; mobil lain masih perlu input hash manual), belum menambah slot livery *standalone* baru.

---

## Struktur Proyek

```text
core/
  schema/      # JSON Schema (manifest, recipe, mod_manifest, backup_meta), tipe TS, parser/encoder PNG, SHA-256 & validator
  byok/        # Adapter BYOK AI seragam (mock-local, openai-compatible, stability-compatible) + KeyStore lokal
importer/      # Local Importer Bridge (127.0.0.1:47832), vicerpf loose-mod pack/install, dry-run, snapshot & revert 1-klik
studio/        # Web Studio UI (Kanvas UV 2D, UV Heatmap, 3D Wireframe, previewer Three.js 3D, panel BYOK & Bridge)
asi/           # Kerangka loader C++17 VITASHA.asi & antarmuka hook tekstur runtime
samples/       # Referensi UV sintetis + preset valid & invalid untuk pengujian
tests/         # Unit & integration test (core schema, importer, byok, studio engine & mesh filter)
```

*(Catatan: folder `studio/public/local_vehicles/` diabaikan oleh `.gitignore`; pengguna menyiapkan/mengekstrak aset `.glb` & template UV lokal mereka sendiri.)*

---

## Menjalankan Test & Verifikasi

```bash
npm install
npm run typecheck
npm test
```

---

## Menjalankan Studio UI & Bridge

```bash
# 1. Jalankan Web Studio UI (http://localhost:5173)
npm run studio

# 2. Jalankan Local Importer Bridge (127.0.0.1:47832) untuk Dry-Run / Apply / Install vicerpf 1-klik
npm run bridge

# Build produksi
npm run studio:build
```

---

## Kredit & Ucapan Terima Kasih

- **Tool Eksternal:** Menggunakan integrasi CLI eksternal dengan [`vicerpf`](https://github.com/0x000NULL/vicerpf) oleh `0x000NULL` untuk inspeksi arsip lokal, konversi `.zft` → `.glb`, dan pemasangan mod ke `VODKA` / `larp` (`vicerpf-modloader`). Tidak ada file biner maupun source code `vicerpf` yang dibundel di repositori ini.
- **Aset Game:** Tidak ada model, tekstur, atau file RPF asli milik game yang didistribusikan di sini. Pengguna menyediakan atau mengekstrak mesh lokal dari salinan mereka sendiri.
- **Kode Studio & Pipeline:** Dibuat oleh `THELASTWIBUPLAY`.
