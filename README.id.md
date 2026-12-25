# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.3.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.3.0` Alpha)**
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

### Pembaruan di `v0.3.0`
- **CLI Ekstraktor Lokal + Auto-Hash (`npm run extract-vehicles`):** Skrip Python portabel untuk mengekstrak `*_hi.zft` → `.glb` ber-`UV2`, heatmap/wireframe warna panel 3D (`Hood`, `Roof`, `Left`, `Right`, `Trunk`, `Front`, `Rear`), paket template GFX `2048x2048` siap-ekspor (`--templates --templates-zip ...`), sekaligus mencocokkan hash diffuse + mask 16-hex secara otomatis dari `ttdb_vehicles_loose_*.ttpf` (dilengkapi routing store genap/ganjil `_0_1` / `_1_1` otomatis di bridge).
- **Galeri Template GFX 1:1 & Download PNG 1-Klik:** Jelajahi semua template mobil lewat modal **UV Templates** lengkap dengan legenda warna panel + panah arah **FRONT**, lalu download guide PNG transparan `2048×2048` atau `4096×4096` untuk dipakai di Photoshop, Clip Studio Paint, GIMP, atau ibisPaint.
- **Penyempurnaan Kualitas Bake (Anti-Fringe) & Export Mod `.zip`:** Bake mask lebih rapi dengan pengaturan **Mask Cutoff** + **Anti-Fringe Edge Bleed** (dilasi RGB tepi stiker agar bebas halo warna), toggle **Mask Preview** langsung di 2D/3D, dan tombol **Export Mod `.zip`** (`vicerpf mod zip`) 1-klik siap dibagikan.
- **Manajer Mod Terpasang & Galeri Preset Lokal:** Daftar & uninstall mod `vicerpf` langsung dari panel Studio Bridge (`GET /api/vicerpf-mods`), ditambah fitur **Saved Presets** (IndexedDB + thumbnail) untuk berpindah desain dengan cepat. *(Catatan: record modkit `vehicleinfo.zmt` berada di `packs.rpf` berbasis hash joaat tanpa nama, sehingga `v0.3.0` mengutamakan manajemen preset & mod terpasang yang cepat.)*
- **Upgrade UX Editor Studio:** **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`), **Center Snap & Garis Panduan**, **Arrow Key Nudge**, **Duplicate Layer**, **Flip H / Flip V**, **Fit Zone**, ubah **UV Zone**, dan edit **Nama Layer**.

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
