# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.9.5`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Masih dalam Tahap Pengembangan (`v0.9.5` Alpha)**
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

### Pembaruan di `v0.9.5`
- **Dynamic In-Memory Slot-Lock Unlock & Restore untuk `Apply` In-Place (`VITASHA.asi v0.9.5`):**
  - **Perbaikan Akar Masalah Mobil Story Putih Polos (`count=207 liv: (none)`):** Pada kendaraan Story yang lahir dari preset (seperti `elegy` preset `0x0F7CEA84`), `presetApply` menyalin *bitmask* kunci slot kit ke `[comp+0x3D0]`. Slot livery Mod Shop kustom (`0x46268FEE`) terkunci bit `1` sedangkan slot livery preset Story (`0x805D8F10`) tidak, sehingga `sync_parts` → `commitPart` (`testBit`) menolak part dingin baru (`0x580D75B2`) tepat setelah part bawaan dicopot.
  - **Unlock Dinamis Saat Runtime & Pemulihan Aman:** `EnsureEnginePartCompBridge` memindai `part_registry_ptr`, `pool_base_ptr`, dan *offset* `commitPart` → `testBit` (`part+0x6C`, `comp+0x3D0`) secara dinamis. Sebelum menambahkan part dingin dan memicu `ForceSyncVehiclePartAppearance`, `EnsureTempPartSlotUnlocked` meng-clear bit slot target di RAM sementara `Save-Lock ON` menahan save, lalu `RestoreTempUnlockedSlotLocks` memulihkan bit kunci asli saat `Revert [Del / Y]` atau `OnUnload`.

### Sorotan `v0.9.4`
- **Perbaikan `getGameBase` & Sinkronisasi Tampilan ModShop Seketika (`VITASHA.asi v0.9.4`):**
  - **Perbaikan Target Scan Modul Game (`ViceHook::getGameBase`):** `FindUniquePatternInExeText` kini memindai base modul game dari `g_vh.getGameBase()` (`larp-image-*.dll` di bawah VODKA) alih-alih `GetModuleHandleW(nullptr)` (`vodka-continued.exe`), serta memperbaiki wildcard 4-byte `handle_off` di `kPatDrainWrapper` agar `EnginePartCompBridge` langsung ter-resolve tanpa fallback sleep.
  - **Sinkronisasi Penampilan ModShop Langsung (`TryForceSyncVehicleAppearanceSeh`):** Tick frame normal hanya memanggil `syncParts(comp, dl=0, 0)` yang melewati pembaruan bitset TXD (`[vehObj+0x680]`) maupun shader/drawable hingga kendaraan di-respawn (penyebab mobil menjadi putih / `reads: 0` saat livery lama dilepas lalu part baru ditambahkan). Jalur `Apply` dan `Revert` kini langsung memicu urutan ModShop yang di-resolve dinamis (`syncParts(comp, 1, 0)` → `sync_txd_bitset(comp)` → `update_veh_shader` + `refresh_drawables`) disertai log state part (`LogVehiclePartsState`).

### Sorotan `v0.9.3`
- **Sinkronisasi Async Multi-Frame untuk `Apply` & `Revert` In-Place Seketika (`VITASHA.asi v0.9.3`):**
  - **Perbaikan Akar Masalah Mobil Putih / `reads: 0` saat Swap In-Place:** Dari analisis *disassembly* sistem *part* kendaraan game, `removeVehiclePart` memakai *staging buffer* async 3-*worker* (`[comp+0x2A0]`); memanggil `addVehiclePart` di *script tick* yang sama menimpa *staging buffer* tersebut sehingga *part* baru gagal dimuat.
  - **Pattern Resolver Dinamis Saat Runtime (`EnginePartCompBridge`):** Memindai dan me-*rebase* `GetVehicleFromVhEntity`, `GetPartCompFromHandle`, serta *offset* antrean async komponen kendaraan (`veh+0x9C`, `comp+0x2A0`, `comp+0x2AC`, `comp+0x2CC`) secara dinamis di memori `game_scarlett_master.exe` (pembacaan *read-only* berpelindung SEH + *fallback* jeda terukur).
  - **Apply & Revert Langsung Tanpa Clone:** `Apply [Enter / A]` dan `Revert [Del / Y]` kini menunggu antar-frame hingga antrean async komponen *idle* (sambil terus menjaga Save-Lock aktif) sebelum memasang *part* target/asli, sehingga *livery* langsung tampil & kembali semula tanpa memanggil ulang lewat Scooter Bros dan tanpa mengubah `savedata`.

### Sorotan `v0.9.2`
- **`Apply` & `Revert` Berubah Seketika In-Place Tanpa Perlu Scooter Bros (`VITASHA.asi v0.9.2`):**
  - Menghilangkan keharusan menyimpan dan memanggil ulang mobil lewat Scooter Bros setiap kali `Apply` atau `Revert`: tombol **`Apply [Enter / A]`** tetap memakai mobil yang sedang kamu naiki (`0` mobil baru, `0` bug bemper putih) dan langsung menukar ke slot dingin `Mod Shop` yang sudah di-prewarm (`.chunk_cache`), tanpa pernah menimpa hash livery aslimu (`0x867D790E` Yago) di VRAM.
  - Tombol **`Revert [Del / Y]`** langsung mengembalikan livery asli (`0x867D790E` / cat polos) di tempat saat itu juga dan melepaskan proteksi save.
  - **Continuous Per-Frame Save-Lock (`holdGameSaves` + `holdPauseSave` + `autosaveRunning` + `OnUnload` restore):** Selama mobil Story mengenakan slot livery sementara (`Story · Save-Lock ON`), setiap frame menahan autosave maupun Pause-Menu Save agar perubahan slot sementara tidak pernah masuk ke savedata, dan langsung membuka kunci save begitu di-`Revert` (atau dipulihkan otomatis saat plugin di-reload via `Insert`).

### Sorotan `v0.9.1`
- **Pure RAM In-Place `Apply` (Tidak Menciptakan Mobil Baru pada Mobil Story/Personal):**
  - Tombol **`Apply [Enter / A]`** kini langsung menimpa hash slot livery mobil yang **sedang kamu naiki** di RAM (`0` spawn *Sandbox Clone*, `0` sentuh `part_id` pada mobil Story/savedata) — sekaligus menghilangkan bug bemper depan putih sementara yang terjadi saat clone me-load 200+ part ulang.
  - Pada mobil spawn sementara (`!IsEntityAMissionEntity`), `Apply` tetap langsung mengganti slot dingin di tempat pada mobil itu juga tanpa kloning. Jika sewaktu-waktu butuh mobil clone preview di jalan, fitur tersebut tetap ada di tombol **`Clone [R / X]`**.
  - Menambahkan lookup masker otomatis dari `part_hash_map.tsv` (`ResolveMaskHashForDiffHash`) agar paket tanpa field `mask_hash` eksplisit tetap ikut memuat cache masker BC7-nya.

### Sorotan `v0.9.0`
- **Mapping Livery Instan `~5 ms` di Dalam Game (`textureSwapAdd` + Cache `.chunk_cache` Persisten):**
  - Menghilangkan jeda **~42 detik** akibat proses encode CPU masker `DXGI 98` BC7 (`2048x2048`) yang sebelumnya dijalankan ulang dari nol oleh `textureReplace` setiap kali game dibuka / tombol `Apply` ditekan.
  - `VITASHA.asi v0.9.0` memvalidasi cache lokal `<DecalName>/.chunk_cache/<key16>/` (`chunks.json` + file `.bin` dijaga signature SHA-256 PNG `cache.sig`) lalu menyuntikkan chunk siap pakai ke ViceHook lewat **`textureSwapAdd` hanya dalam `~5 ms`** — termasuk saat **Early-Boot Pin** sebelum savegame streaming selesai.
  - Jika PNG baru belum punya cache saat `Apply` pertama di game, `VITASHA.asi` otomatis mem-bake `.chunk_cache` **1 kali saja** via `vicerpf texture encode` (mengambil path langsung dari `rpfModInfo`) disertai progres `Step 1/2` / `Step 2/2` di drawer `F12`, lalu seluruh pemakaian berikutnya menjadi instan.
- **Pre-Warm Otomatis Studio Bridge & CLI (`importer/bridge.ts` + `scripts/prewarm_cache.py`):**
  - Tombol **Import ke VITASHA** di Web Studio kini langsung mengantrekan pre-baking `.chunk_cache` untuk slot `modshop` dingin teratas secara asynchronous di background tanpa menahan respons Studio.
  - Tersedia command `npm run prewarm-cache -- --runner vodka --max-slots 2` (`scripts/prewarm_cache.py`) untuk memanaskan cache seluruh paket di folder `VITASHA/` sebelum masuk ke game.

### Sorotan `v0.8.1`
- **Prioritas Slot Mod Shop UV2 Penuh (`export_part_map.py` + `vitasha_core.cpp`):** Menyaring 199 slot parsial `0x3FCBD073` (seperti `0x379DB02E` pada `elegy` & `0x5FC83147` pada `sultan`) yang menyebabkan stiker menumpuk setengah dengan tekstur lama, dan otomatis memilih slot bengkel Mod Shop `0x46268FEE` yang bersih (`Spymaid` / `CSI` pada `elegy`, `Grease Nation` / `CSI` / `Guffy` pada `sultan`) lengkap dengan `livery_01_mask.png`.
- **Anti-Polusi Cache Mipmap VRAM & Full `256+` Part Strip (`dllmain.cpp`):** Mewajibkan duduk di mobil target saat `Apply` agar tekstur bawaan (`9020be3013f8e83b`) tidak terkotori mipmap rendah di VRAM saat menekan tombol dari luar mobil, membaca/menghapus seluruh `>128` part via `GetAllVehicleParts`, serta memastikan **`Revert [Del / Y]`** tetap mereset `g_preview_clone` ke livery asli/cat polos meski ditekan sambil berdiri di luar mobil.

### Sorotan `v0.8.0`
- **Hybrid Cold `part_id` Sandbox Engine (`VITASHA.asi v0.8.0`):**
  - Baik **`Apply [Enter / A]`** maupun **`Preview [R / X]`** kini otomatis berpindah memakai `part_id` dingin/uncached (`FindColdPreviewPart` + pelacak hash VRAM `g_hot_diff_hashes`), sehingga mobil spawn polos tanpa livery (seperti `sultan`) maupun mobil setelah siklus Pin/Unpin langsung men-stream stiker secara instan (`reads > 0`).
  - **Proteksi Savedata Otomatis (`IS_ENTITY_A_MISSION_ENTITY` + ViceHook `holdGameSaves`):** Jika kamu sedang menaiki mobil Story/Personal yang terikat savedata, `Apply` otomatis membuat 1 **Sandbox Clone** (menyalin semua `256+` part cat/velg/bodykit dan membiarkan mobil savedata aslimu utuh 100%). Begitu berada di Sandbox Clone atau mobil spawn sementara (`!IsEntityAMissionEntity`), **`Apply`** maupun **`Revert [Del / Y]`** menukar `part_id` **langsung di tempat (`<0.1s`)** tanpa perlu respawn lagi — sehingga `Revert` langsung mengembalikan livery bawaan (seperti Yago) atau cat polos di layar seketika, dengan `0%` risiko merusak savedata!

### Sorotan `v0.7.4`
- **Cold-Slot `Preview Clone [R / X]` (`FindColdPreviewPart`) & Salin Penuh `256+` Part:** Memasang slot livery dingin hanya pada clone sementara `new_car` tanpa pernah mengubah mobil pribadimu (`0%` risiko savedata).
- **Early-Boot Pin Auto-Load (`EarlyBootPinMain`):** Mengaktifkan paket yang di-Pin (`[P / RT]`) ~0,3 detik setelah `VITASHA.asi` dimuat sebelum loading savegame men-stream tekstur mobil ke VRAM.

### Sorotan `v0.7.3`
- **Smart Auto-Match Slot Mobil (`ResolvePartTextureBinding` + `scripts/export_part_map.py`):** `VITASHA.asi` membaca part livery yang sudah terpasang di mobil secara read-only (`getVehicleParts`) dan otomatis mengarahkan `textureReplace` (+ `textures/livery_01_mask.png` otomatis dari `bridge.ts`) ke hash slot aktif tersebut (`602` mapping part lewat `part_hash_map.tsv`) — langsung bekerja tanpa menyentuh `addVehiclePart`/`removeVehiclePart` pada mobil savedata.
- **`Preview Clone [R / X]` Aman (`g_preview_clone`):** Men-spawn mobil clone sementara 4,2 m di depan tanpa mengubah atau menghapus mobil pribadimu yang tersimpan (`SetVehicleAsNoLongerNeeded` hanya pada clone).

### Sorotan `v0.7.2`
- **Kunci Proteksi Savedata Pure-RAM (`VITASHA.asi v0.7.2`, `allow_part_edits: false`):** Menutup bug mutasi savedata akibat `part_id` paket lama atau pengeditan part (`addVehiclePart`/`removeVehiclePart`) yang dapat terbawa ke save/autosave dan membuat mobil berpindah slot livery setelah reload meski sudah di-`Revert`. Kini `VITASHA.asi` mengabaikan `part_id` secara permanen saat `allow_part_edits=false` (hanya `textureReplace` & `textureSwapRemove` di RAM).
- **Fallback 117 Mobil Ringan `uv_presets` (`scripts/export_uv_presets.py`):** Menyertakan wireframe/heatmap UV2 2D dan `uv_zones.json` untuk 117 mobil (`~16 MB`, `0` file `.glb`/tekstur Rockstar) agar Web Studio publik langsung bisa dipakai semua mobil tanpa file game.

### Sorotan `v0.7.1`
- **Mode Web Bebas Aset Rockstar & Auto-UV2 `.glb` Langsung di Browser (`uvTemplateExport.ts` + `meshFilter.ts` + `App.tsx`):**
  - **Tanpa Hosting File Rockstar, Tetap Bisa Direview:** Meski `studio/public/local_vehicles/` kosong saat di-deploy publik, Web Studio berjalan normal di **Hosted Asset-Free Mode** dengan model 3D *Reference Coupe* interaktif, spek slot 117 kendaraan, BYOK AI, dan export PNG/SVG/ZIP.
  - **Drag & Drop `.glb` Mana Saja ke Browser (Tanpa Compiling `vicerpf`!):** User cukup memakai binary resmi **siap pakai** `vicerpf.exe` (tidak perlu compile — bahkan `ViceHook 0.36.0` sudah membundelnya di `%LOCALAPPDATA%\ViceHook\vicerpf\vicerpf.exe`!), jalankan `vicerpf convert <mobil>_hi.zft --format glb`, lalu drag `.glb`-nya ke viewport Studio. Browser otomatis membaca `TEXCOORD_2` (`uv2`) atau `livery_uv2`, membentuk wireframe + heatmap UV 2D + zona panel + preview 3D secara instan.
  - **Ekstraksi Cepat 1 Mobil (`--vehicle`):** `npm run extract-vehicles -- --vehicle sultan,elegy` mengekstrak 1–2 mobil lokal hanya dalam ~2–3 detik tanpa menunggu seluruh 117 kendaraan.
- **Perbaikan Konflik Tombol `VITASHA.asi v0.7.1` & Dukungan `ViceHook 0.36.0` / `vicerpf 0.16.0`:**
  - Shortcut keyboard dipindah dari `F6` → **`F12`** agar tidak bentrok dengan `VODKA`/`larp` (`F5–F10`) dan Garage (`F11`).
  - Shortcut controller diubah dari `LB+Down` → **`RB+Down`** / **`R1+Down`** (rapi sejajar dengan `ViceMenu` `RB+Right` dan `Kerosene` `RB+Left`), disertai **`holdGamePad` asimetris** agar menekan `D-Pad Down` saja saat menyetir tidak memblokir `RB`/`LB` maupun memicu spam `ViceHook.log`.
  - Script rilis siap-pakai (`scripts/package_release.ps1` / `npm run package:release`) mengemas `VITASHA-v0.7.1.zip` (`VITASHA.asi` + `vitasha_asi_probe.exe` + `.sha256`) agar user tidak perlu Visual Studio/CMake.

### Sorotan `v0.7.0`
- **Transparansi Alpha Otomatis untuk Slot Maskless (`baker.ts` + `App.tsx` + `bridge.ts`):** Saat mengimpor stiker ke slot **Maskless RGBA** (`Companion Mask Hash` kosong), Studio kini otomatis mengekspor alpha transparan asli (`alpha = 0` di luar stiker) alih-alih mengisi background cat gelap solid, sehingga cat asli mobil di game tetap utuh.
- **Nama Livery Asli Bengkel & Pengecekan Resolusi (`extract_vehicles.py --enrich-labels` + Studio UI):** Menghubungkan rantai `vehicleinfo` → `catalog_sp` (`_0x00000106`) → tabel bahasa `american_final.rpf` sehingga dropdown menampilkan nama Vice Auto Customs (*CSI Anime Special Edition*, *Spymaid X Edition*, *Twin Stripe*, *Grease Nation Racer*, dll.), tipe slot `[Masked]` vs `[RGBA Maskless]`, serta dimensi `2048×2048` + peringatan/validasi otomatis jika ukuran Bake Studio berbeda dari ukuran slot target.
- **Auto-Connect Bridge saat Studio Dibuka & Fitur `VITASHA.asi`:** Koneksi otomatis ke `127.0.0.1:47832`, filter mobil aktif (`Left/Right` / `D-Pad Left/Right`), **Pin Startup Auto-Load** (`P` / `RT/R2`), dan pemantau folder `VITASHA/` setiap ~1,5 detik.

### Fitur Utama `v0.6.0`
- **External RAM Replace 1-Klik via `VITASHA.asi` (`0 GB` RPF, Aman Savedata) + Support Controller:**
  - Studio Bridge UI ([ImporterBridgePanel.tsx](studio/src/components/ImporterBridgePanel.tsx) + `/api/vitasha-install`) langsung mengekspor PNG + `mod_manifest.json` ke `<VODKA|larp>/VITASHA/<Nama>/` memakai hash slot bawaan mana pun (`115/115` kendaraan) — **tanpa mengubah file `.rpf` atau menyuntik `part_id` asing ke savedata**.
  - Plugin ViceHook C++17 ([asi/](asi/README.md)) dibuka lewat **`F12`** (keyboard) atau **`RB + D-Pad Down`** / **`R1 + Down`** (controller **Xbox** & **PlayStation**) — menjaga **`F4`**, **`F5–F10`** (`VODKA`/`larp`), dan **`F11`** tetap bersih.
  - Perbaikan UV2 pintu kendaraan (`extract_vehicles.py`, `meshFilter.ts`, `Viewport3D.tsx`), `vicerpf mod live`, `clip_to_zone`, klik panel 3D, serta text & racing stripes bawaan.

### Fitur Utama `v0.5.0`
- **Pemetaan Hash `115 / 115` Kendaraan (100%):** `extract_vehicles.py` membaca `vehicle_metadata.rpf`, `texture-labels.tsv`, serta siluet IoU dengan `TEXCOORD_2` asli, perbaikan `iota`, bounding `uv_zones.json` per-panel, serta dukungan **`vicerpf 0.15.0`** & **`ViceHook 0.34.0`**.

### Fitur Utama `v0.4.0` & `v0.3.0`
- **Kontrol Kanvas 2D Pro & Preset Cat 3D (`v0.4.0`):** **2D Zoom** (`100%–800%`), **Pan** (`Space+Drag`), resize/rotate handle di kanvas, **Aspect Lock**, preset **3D Finish** (**Glossy**, **Satin**, **Matte**, **Metallic**), paket template berlapis `.svg`/`.zip`, serta tombol **Activate Livery (Auto-Switch)** & **Rescan** di `VITASHA.asi`.
- **CLI Ekstraktor Lokal & Export Mod `.zip` (`v0.3.0`):** Mengekstrak `*_hi.zft` → `.glb` ber-`UV2`, heatmap/wireframe warna panel 3D, template GFX `2048×2048` / `4096×4096`, **Mask Cutoff**, **Anti-Fringe Edge Bleed**, **Undo/Redo**, **Saved Presets**, serta manajemen `vicerpf mod`.

---

## Prasyarat & Batasan Saat Ini (WIP)

- **Membutuhkan [`vicerpf`](https://github.com/0x000NULL/vicerpf) dan [`ViceHook`](https://github.com/0x000NULL/vicehook) Versi Siap Pakai (Tanpa Compiling):**
  - **`vicerpf` (`0.15.0+`, binary `0.16.0` juga sudah dibundel di `ViceHook 0.36.0`)** untuk mengekstrak `.zft` → `.glb` (drag-and-drop 1 `.glb` langsung di Studio atau batch `npm run extract-vehicles`), encode `.ttpf` RAM swap di dalam game, serta mengemas mod `.rpf`/`.zip` opsional.
  - **`ViceHook` (`0.25.0+`, teruji `0.36.0`)** menjalankan plugin [VITASHA.asi](asi/README.md) untuk pemasangan livery 0 GB via RAM (`F12` atau controller `RB+Down` / `R1+Down`).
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

### Memasang / Build `VITASHA.asi` (Plugin In-Game)

Unduh arsip siap pakai **`VITASHA-v0.9.5.zip`** dari GitHub Releases (tanpa perlu compiler C++), atau build sendiri lalu kemas via `npm run package:release`:

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Salin `mods/VITASHA.asi` ke folder `mods/` milik runner (`%LOCALAPPDATA%\VODKA\mods\`), letakkan folder paket stiker di `<runner>\VITASHA\<DecalName>\`, lalu tekan **`F12`** (keyboard) atau **`RB + D-Pad Down`** / **`R1 + Down`** (controller) di dalam game. Uji offline lewat `.\asi\build\Release\vitasha_asi_probe.exe "%LOCALAPPDATA%\VODKA"` dan lihat detail kontrol di [asi/README.md](asi/README.md).

---

## Kredit & Ucapan Terima Kasih

- **Tool Eksternal:** Menggunakan integrasi CLI/SDK eksternal dengan [`vicerpf`](https://github.com/0x000NULL/vicerpf) dan [`ViceHook`](https://github.com/0x000NULL/vicehook) oleh `0x000NULL` untuk inspeksi arsip lokal, konversi `.zft` → `.glb`, overlay Direct2D / RAM texture swap in-game, serta pemasangan mod ke `VODKA` / `larp`. Tidak ada file biner maupun source code `vicerpf` atau `ViceHook` yang dibundel di repositori ini.
- **Aset Game:** Tidak ada model, tekstur, atau file RPF asli milik game yang didistribusikan di sini. Pengguna menyediakan atau mengekstrak mesh lokal dari salinan mereka sendiri.
- **Kode Studio & Pipeline:** Dibuat oleh `THELASTWIBUPLAY`.
