# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.6.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.6.0` Alpha)**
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

### Pembaruan di `v0.6.0`
- **Mode Experimental Standalone Decal Slot (`packs.rpf` + `global.json`):** Modul [standaloneSlot.ts](importer/standaloneSlot.ts) + endpoint `/api/vicerpf-standalone-check`, pilihan **Deploy Mode** (*Replace Stock Livery* vs *Standalone Slot*), input nama livery in-game (`global.json`), serta tombol **Check XML Slot** (terverifikasi offline via `vicerpf 0.15.0 mod check` -> `0 errors` tanpa menimpa livery bawaan).
- **`vicerpf mod live` Watcher + Proxy Dev Vite & PNA Chromium:** Local Importer Bridge menambahkan `Access-Control-Allow-Private-Network: true`, routing `/bridge-proxy` di `vite.config.ts`, serta tombol **Start Live / Push Live / Stop Live** untuk dorong update PNG secara langsung.
- **Fitur Studio Baru (Clip-to-Panel, Klik Panel 3D & Kamera, Text Tool, Badge UV2):**
  - **Clip Layer to Panel Silhouette (`clip_to_zone`)**: Memotong stiker agar rapi mengikuti bentuk siluet panel dari `heatmap.png` di kanvas maupun saat bake akhir.
  - **Klik Panel di Viewport 3D & Quick Camera:** Klik langsung bagian bodi mobil 3D + tombol **Iso / Top / Left / Right / Front / Rear**.
  - **Text Decal & Dual Racing Stripes Bawaan:** Membuat stiker teks ber-outline dan strip balap langsung di Studio tanpa app eksternal.
  - **Badge `Mapped UV2 Panels` & Info Slot Diperkaya:** Menampilkan panel UV2 apa saja yang aktif per kendaraan (`115/115`) beserta metadata urutan `Slot #` / jenis shader.

### Fitur Utama `v0.5.0`
- **Pemetaan Hash `115 / 115` Kendaraan (100%):** `extract_vehicles.py` membaca `vehicle_metadata.rpf`, `texture-labels.tsv`, serta siluet IoU dengan `TEXCOORD_2` asli, perbaikan `iota`, bounding `uv_zones.json` per-panel, serta dukungan **`vicerpf 0.15.0`** & **`ViceHook 0.34.0`**.

### Fitur Utama `v0.4.0` & `v0.3.0`
- **Kontrol Kanvas 2D Pro & Preset Cat 3D (`v0.4.0`):** **2D Zoom** (`100%–800%`), **Pan** (`Space+Drag`), resize/rotate handle di kanvas, **Aspect Lock**, preset **3D Finish** (**Glossy**, **Satin**, **Matte**, **Metallic**), paket template berlapis `.svg`/`.zip`, serta tombol **Activate Livery (Auto-Switch)** & **Rescan** di `VITASHA.asi`.
- **CLI Ekstraktor Lokal & Export Mod `.zip` (`v0.3.0`):** Mengekstrak `*_hi.zft` → `.glb` ber-`UV2`, heatmap/wireframe warna panel 3D, template GFX `2048×2048` / `4096×4096`, **Mask Cutoff**, **Anti-Fringe Edge Bleed**, **Undo/Redo**, **Saved Presets**, serta manajemen `vicerpf mod`.

---

## Prasyarat & Batasan Saat Ini (WIP)

- **Membutuhkan [`vicerpf`](https://github.com/0x000NULL/vicerpf):** Kamu wajib memiliki `vicerpf` secara lokal untuk:
  1. **Mengekstrak & memuat aset kendaraan** lewat `npm run extract-vehicles -- --game <FOLDER_GTA6> --match-hashes` (`.zft` → `.glb` + template `UV2` ke `studio/public/local_vehicles/`), dan
  2. **Mengemas (pack), ekspor `.zip`, & memasang mod hasil bake** ke folder `mods` milik `VODKA` / `larp` (`vicerpf mod init` / `install` / `zip` / `list`).
- **Metode Replace Tekstur:** Pemetaan `UV2` 1:1 sudah berjalan lancar in-game pada kendaraan yang hash-nya sudah terpetakan otomatis maupun diisi manual (16-hex); injeksi slot *standalone* baru masih menjadi bahan riset lanjutan.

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
