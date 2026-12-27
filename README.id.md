# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.7.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.7.0` Alpha)**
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

### Pembaruan di `v0.7.0`
- **Transparansi Alpha Otomatis untuk Slot Maskless (`baker.ts` + `App.tsx` + `bridge.ts`):** Saat mengimpor stiker ke slot **Maskless RGBA** (`Companion Mask Hash` kosong), Studio kini otomatis mengekspor alpha transparan asli (`alpha = 0` di luar stiker) alih-alih mengisi background cat gelap solid, sehingga cat asli mobil di game tetap utuh.
- **Nama Livery Asli Bengkel & Pengecekan Resolusi (`extract_vehicles.py --enrich-labels` + Studio UI):** Menghubungkan rantai `vehicleinfo` → `catalog_sp` (`_0x00000106`) → tabel bahasa `american_final.rpf` sehingga dropdown menampilkan nama Vice Auto Customs (*CSI Anime Special Edition*, *Spymaid X Edition*, *Twin Stripe*, *Grease Nation Racer*, dll.), tipe slot `[Masked]` vs `[RGBA Maskless]`, serta dimensi `2048×2048` + peringatan/validasi otomatis jika ukuran Bake Studio berbeda dari ukuran slot target.
- **Auto-Connect Bridge saat Studio Dibuka:** `ImporterBridgePanel` otomatis mengecek koneksi `127.0.0.1:47832` & memuat daftar `VITASHA RAM Packages` saat halaman dibuka tanpa perlu klik `Ping` manual.
- **Peningkatan `VITASHA.asi v0.7.0` (Filter Mobil, Pin Startup, Auto-Sync):**
  - **Filter Mobil Aktif (`Left/Right`, `Tab`, `D-Pad Left/Right`, atau klik `[Filter]`):** Mengurutkan livery yang cocok dengan mobil yang sedang dinaiki ke paling atas, plus mode *Current Car Only* vs *All Cars*.
  - **Pin Auto-Load saat Start Game (`P` atau `RT / R2`):** Menyimpan stiker favorit ke `VITASHA/vitasha_config.json` (`pinned_package`) supaya langsung aktif otomatis saat game dibuka.
  - **Auto-Detect Folder Studio:** Memantau perubahan timestamp `VITASHA/` setiap ~1,5 detik agar paket baru/update dari Web Studio otomatis masuk ke drawer dan langsung disinkronkan ulang ke slot RAM yang sedang aktif.

### Fitur Utama `v0.6.0`
- **External RAM Replace 1-Klik via `VITASHA.asi` (`0 GB` RPF, Aman Savedata) + Support Controller:**
  - Studio Bridge UI ([ImporterBridgePanel.tsx](studio/src/components/ImporterBridgePanel.tsx) + `/api/vitasha-install`) langsung mengekspor PNG + `mod_manifest.json` ke `<VODKA|larp>/VITASHA/<Nama>/` memakai hash slot bawaan mana pun (`115/115` kendaraan) — **tanpa mengubah file `.rpf` atau menyuntik `part_id` asing ke savedata**.
  - Plugin ViceHook C++17 ([asi/](asi/README.md)) dibuka lewat **`F6`** (keyboard) atau **`LB + D-Pad Down`** / **`L1 + Down`** (controller **Xbox** & **PlayStation**) — menjaga **`F4`**, **`F7`**, dan **`F8`** tetap bersih.
  - Perbaikan UV2 pintu kendaraan (`extract_vehicles.py`, `meshFilter.ts`, `Viewport3D.tsx`), `vicerpf mod live`, `clip_to_zone`, klik panel 3D, serta text & racing stripes bawaan.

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
- **External RAM Replace (`0 GB`, Aman untuk Savedata):** Mengganti tekstur slot livery bawaan langsung di RAM via `VITASHA.asi` tanpa menyentuh file `.rpf` maupun menulis ID part asing ke savedata — ketika mod dilepas, save game tetap utuh dengan livery standar. *(Mode injeksi RPF standalone dinonaktifkan di UI/Bridge demi keamanan savedata.)*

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
