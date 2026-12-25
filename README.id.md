# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.4.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.4.0` Alpha)**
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

### Pembaruan di `v0.4.0`
- **Kontrol Kanvas 2D Pro & Preset Cat 3D:** Mendukung **2D Zoom** (`100%–800%`) pakai mouse wheel, **Pan** (`Space+Drag` / tombol tengah mouse), **Resize Handle di keempat sudut + Knob Rotasi** langsung di kanvas (`Shift` untuk kelipatan `15°`), tombol **Aspect Lock** (`Scale X ↔ Scale Y`), tombol **Center** di dalam zone aktif, serta pilihan **3D Finish** (**Glossy**, **Satin**, **Matte**, **Metallic**).
- **Ekspor Paket Template GFX Berlapis (SVG + Layered ZIP):** Unduh template vektor **`.svg`** berlapis (`layer_01_grid_256px`, `layer_02_panel_zone_tints`, `layer_03_uv_wireframe_seams`, `layer_04_panel_labels_and_arrows`) atau paket **Layered `.zip`** berisi file PNG terpisah per layer, komposit PNG, vektor SVG, dan `README.txt`—termasuk dukungan template **Reference Coupe** saat dibuka secara statis tanpa aset lokal.
- **Ekspansi Auto-Hash Multi-Res & Pemilih Slot Hash:** `npm run extract-vehicles -- --match-hashes` kini memindai tekstur **`2048×2048` maupun `1024×1024`** di `ttdb_vehicles.ttpf` + `ttdb_vehicles_loose_*.ttpf` (memetakan 30 kendaraan / 50 kandidat slot dari dump lokal), dilengkapi dropdown **Stock Livery Hash Slot** di panel Bridge untuk memilih slot yang ingin ditimpa.
- **Peningkatan `VITASHA.asi` (C++17 ViceHook):** Urutan menu paket alfabetis, opsi `auto_uninstall_conflicts` di `vitasha_config.json`, deteksi `target_hash` `16-hex` otomatis dari folder `data/`, tombol **Activate Livery (Auto-Switch)** untuk melepas mod `vitasha-*` yang bentrok sebelum `rpfModInstall`, serta aksi **Rescan VITASHA/ & Refresh Mods** dan **Uninstall All Active VITASHA Mods** di ViceMenu (`asi/build/Release/VITASHA.asi`).

### Fitur Utama `v0.3.0`
- **CLI Ekstraktor Lokal (`npm run extract-vehicles`):** Mengekstrak `*_hi.zft` → `.glb` ber-`UV2`, heatmap/wireframe warna panel 3D (`Hood`, `Roof`, `Left`, `Right`, `Trunk`, `Front`, `Rear`), dan template GFX `2048×2048` / `4096×4096`.
- **Anti-Fringe Bake & Export Mod `.zip`:** Pengaturan **Mask Cutoff**, **Anti-Fringe RGB Edge Bleed**, **Mask Preview**, **Undo / Redo**, **Saved Presets** (IndexedDB), serta manajemen `vicerpf mod zip` / `list` / `uninstall`.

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
