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
- **Menu Drawer In-Game `VITASHA.asi` (External RAM Swap `0 GB` RPF) + Support Controller:**
  - Plugin ViceHook C++17 ([asi/](asi/README.md)) dengan panel Direct2D khusus yang dibuka lewat **`F6`** (keyboard) atau **`LB + D-Pad Down`** / **`L1 + Down`** (controller **Xbox** & **PlayStation**) — menjaga **`F4`** (ViceMenu), **`F7`** (First Person), dan **`F8`** (FPS VODKA) tetap bersih.
  - Cukup taruh folder stiker `<DecalName>/` (`mod_manifest.json` + `.png` `2048×2048`) di `<VODKA|larp>/VITASHA/` lalu apply langsung ke RAM via `textureReplace` + `addVehiclePart` memakai **donor slot non-anime maskless** (`elegy` `0x379DB02E`, `sultan` `0x3854D4F0` ↔ rotasi ping-pong `0x5FC83147`) tanpa rebuild RPF `25+ GB`.
  - Dilengkapi preview PNG real-time, snapshot **Before/After** untuk **Revert** 1-klik ke livery original/bawaan, **Refresh Car** (respawn salinan mobil bebas cache tekstur), **No RoofWing** (hapus spoiler atap putih `elegy_roof_spoiler_histr_01`), proteksi `holdGamePad` anti-bentrok (dengan **Right Stick** tetap bebas untuk memutar kamera mobil), hint tombol otomatis Xbox/PS (`getPadKind`), serta kustomisasi `toggle_key` & `toggle_pad_combo` di `VITASHA/vitasha_config.json`.
- **Perbaikan UV Pintu & Mode Experimental Standalone RPF (`packs.rpf` + `global.json`):**
  - Pembaruan `extract_vehicles.py`, `meshFilter.ts`, dan `Viewport3D.tsx` agar mesh **pintu kendaraan** ikut ter-render pada template 2D `UV2` maupun preview 3D.
  - Pengembangan [standaloneSlot.ts](importer/standaloneSlot.ts) + endpoint `/api/vicerpf-standalone-check` (**Deploy Mode** *Replace Stock Livery* vs *Standalone Slot*, patch `lights_and_vehicleinfo`, katalog item `story000`, unlocks, dan `idb_vehiclemod`, terverifikasi offline via `vicerpf 0.15.0 mod check` -> `0 errors`).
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

- **Membutuhkan [`vicerpf`](https://github.com/0x000NULL/vicerpf) dan [`ViceHook`](https://github.com/0x000NULL/vicehook):**
  - **`vicerpf` (`0.15.0+`)** dipakai untuk mengekstrak `.zft` → `.glb` + template `UV2` (`npm run extract-vehicles`), encode `.ttpf` RAM swap di dalam game, serta mengemas mod `.rpf`/`.zip` opsional untuk `VODKA` / `larp`.
  - **`ViceHook` (`0.25.0+`, teruji `0.34.0`)** menjalankan plugin in-game [VITASHA.asi](asi/README.md) untuk pemasangan livery 0 GB via RAM (`F6` atau controller `LB+Down` / `L1+Down`).
- **Replace Eksternal vs RPF Standalone:** Slot donor **non-anime** `2048×2048` sudah dipetakan untuk pasang instan di RAM pada `elegy` dan `sultan` (serta hash 16-hex kustom untuk mobil lain); injeksi slot RPF standalone membutuhkan rebuild virtual mod yang lebih berat (`25+ GB`) dibanding alur External RAM `VITASHA.asi` (`0 GB`).

---

## Struktur Proyek

```text
core/
  schema/      # JSON Schema (manifest, recipe, mod_manifest, backup_meta), tipe TS, parser/encoder PNG, SHA-256 & validator
  byok/        # Adapter BYOK AI seragam (mock-local, openai-compatible, stability-compatible) + KeyStore lokal
importer/      # Local Importer Bridge (127.0.0.1:47832), vicerpf loose-mod pack/install, dry-run, snapshot & revert 1-klik
studio/        # Web Studio UI (Kanvas UV 2D, UV Heatmap, 3D Wireframe, previewer Three.js 3D, panel BYOK & Bridge)
asi/           # Plugin C++17 VITASHA.asi in-game Direct2D Livery Studio (ViceHook RAM swap + support controller Xbox/PS)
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

### Build `VITASHA.asi` (Plugin In-Game)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Salin `asi/build/Release/VITASHA.asi` ke folder `mods/` milik runner (`%LOCALAPPDATA%\VODKA\mods\`), letakkan folder paket stiker di `<runner>\VITASHA\<DecalName>\`, lalu tekan **`F6`** (keyboard) atau **`LB + D-Pad Down`** / **`L1 + Down`** (controller) di dalam game. Uji offline lewat `.\asi\build\Release\vitasha_asi_probe.exe "%LOCALAPPDATA%\VODKA"` dan lihat detail kontrol di [asi/README.md](asi/README.md).

---

## Kredit & Ucapan Terima Kasih

- **Tool Eksternal:** Menggunakan integrasi CLI/SDK eksternal dengan [`vicerpf`](https://github.com/0x000NULL/vicerpf) dan [`ViceHook`](https://github.com/0x000NULL/vicehook) oleh `0x000NULL` untuk inspeksi arsip lokal, konversi `.zft` → `.glb`, overlay Direct2D / RAM texture swap in-game, serta pemasangan mod ke `VODKA` / `larp`. Tidak ada file biner maupun source code `vicerpf` atau `ViceHook` yang dibundel di repositori ini.
- **Aset Game:** Tidak ada model, tekstur, atau file RPF asli milik game yang didistribusikan di sini. Pengguna menyediakan atau mengekstrak mesh lokal dari salinan mereka sendiri.
- **Kode Studio & Pipeline:** Dibuat oleh `THELASTWIBUPLAY`.
