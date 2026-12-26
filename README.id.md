# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.5.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.5.0` Alpha)**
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

### Pembaruan di `v0.5.0`
- **Pemetaan Hash Stock `115 / 115` Kendaraan (100%):** `scripts/extract_vehicles.py` kini membaca `vehicle_metadata.rpf` (`<vehicle>/vehicleinfostr.zmt.xml` record `_0xB07176AB` / `_0xD62C0436`), `vicerpf names textures` (`texture-labels.tsv`), serta fallback IoU siluet — memetakan hash difus/mask dan thumbnail preview untuk seluruh `115` kendaraan lokal (termasuk livery parsial seperti `paragon`, `iota`, `zorrusso`, `emperor`, dan `ruiner`).
- **Native `TEXCOORD_2`, Bound Panel `uv_zones.json` & Perbaikan Cab-Over (`iota`):** `extract_vehicles.py` dan `importer/bridge.ts` otomatis mendeteksi versi `vicerpf.exe` terbaru (`vicerpf 0.15.0`), membaca `TEXCOORD_2` langsung dari `.glb` (`vicerpf 0.10+`, tetap mendukung fallback `.zft`), memperbaiki klasifikasi panel truk/kabin datar seperti `iota`, dan menulis bounding box per-panel (`hood`, `roof`, `trunk`, `body_left`, `body_right`, `front_bumper`, `rear_bumper`, `spoiler`, `full_uv`) ke setiap `uv_zones.json`.
- **Remapping Studio, Tombol "Fit / Starter" & Status `vicerpf` Bridge:** Perpindahan kendaraan kini memetakan ulang layer dengan rapi dan menambatkan ulang layer yang panelnya tidak tersedia di mobil tujuan, ditambah tombol 1-klik **Fit** & **Starter** di bar **Layers** serta tampilan versi `vicerpf` pada status **Local Importer Bridge**.
- **Riset Slot Dekal Standalone (`vicerpf 0.15.0` Offline Prototype):** Terverifikasi secara offline lewat `vicerpf mod check` (`0 errors`) bahwa penambahan item `_0xB07176AB` + `_0x0CAEF606` (`0x46268FEE`) ke `sultan/vehicleinfo.zmt.xml` & `vehicleinfostr.zmt.xml` beserta tekstur baru `<hash>.png` di `ttdb_vehicles_loose_0_1.ttpf` lolos validasi schema tanpa menimpa livery bawaan (pengujian langsung di dalam game menjadi langkah riset berikutnya).
- **Sinkronisasi Toolchain Terbaru:** Divalidasi dengan **`vicerpf 0.15.0`**, **`vicerpf_mods.dll v0.2.7`**, dan **`ViceHook 0.34.0`**, dengan `VITASHA.asi` (`v0.4.0` Auto-Switch / Rescan) sudah dipasang & di-probe di `VODKA`.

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
