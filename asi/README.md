# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll` >= `0.25.0`, teruji dengan `0.36.0`)**.

## Fitur Utama (`v0.9.5` — Instant ModShop-Synced & Dynamic Slot-Unlocked In-Place Swap + Continuous Save-Lock + `.chunk_cache`)
1. **Menu Drawer Khusus (`F12` atau Controller `RB+Down` / `R1+Down`, bebas bentrok `F4` ViceMenu, `F5–F10` VODKA/larp, & `F11` Garage):**
   - Panel floating Direct2D khusus (`drawGradient`, `drawRect`, `drawTextFont`, `drawImage` thumbnail PNG real-time) dengan navigasi **Keyboard** (`Up`/`Down`/`Left`/`Right`/`Enter`/`R`/`Del`/`P`/`C`/`F5`/`F12`), **Mouse** (`click`/`scroll`), dan **Controller Xbox & PlayStation** (`getPadState` + `getPadKind` + `holdGamePad` asimetris agar `DPAD_DOWN` normal tetap mulus).
   - Kontrol Controller saat drawer terbuka: `D-Pad Up/Down` / `Left Stick` navigasi list, `D-Pad Left/Right` filter mobil aktif vs semua, **`A/Cross` Apply In-Place Instan (`0` mobil baru, langsung menukar slot dingin pada mobil yang dinaiki sambil mengaktifkan Save-Lock)**, **`X/Square` Clone (opsional, spawn 1 Sandbox Clone)**, **`Y/Triangle` Revert Instan (mengembalikan livery asli seketika & membuka kunci save)**, `RT/R2` Pin Auto-Load saat start game, `LT/L2` No RoofWing, `RB/R1` Rescan, `B/Circle` Tutup, serta **Right Stick** tetap bebas untuk memutar kamera mobil.
   - Memblokir input game sementara menu terbuka (`inputOwnerPush` + `holdGamePad` anti-bleed) agar tombol aksi tidak memicu keluar mobil / rem / HUD game.
2. **Instant Pre-Baked Chunk Cache (`~5ms`, `textureSwapAdd`) + Auto-Cache Encoder:**
   - **Mengatasi Stalling ~42 Detik Masker BC7 (`DXGI 98`):** Sebelum `v0.9.0`, setiap `Apply` memanggil `textureReplace` dari nol dan membuang hasil encode BC7 (~42 detik per masker `2048x2048` saat unmount/reboot). Kini `VITASHA.asi` mengecek `<DecalName>/.chunk_cache/<key16>/` (`chunks.json` + `.bin` tervalidasi signature SHA-256 PNG `cache.sig`) dan memanggil **`textureSwapAdd`** secara langsung dalam **`~5 ms`**!
   - Jika `.chunk_cache` belum ada saat `Apply` pertama di dalam game, `VITASHA.asi` otomatis memanggil `vicerpf texture encode` (jalur diambil dari `rpfModInfo`) **1 kali saja** ke `.chunk_cache/<key16>/` sambil menampilkan status progres `Step 1/2` / `Step 2/2`, sehingga seluruh `Apply` / `Pin` / pergantian mobil berikutnya berjalan instan.
   - Dapat dipre-encode lebih awal di luar game lewat **`npm run prewarm-cache -- --runner vodka`** (`scripts/prewarm_cache.py`) maupun otomatis di background setiap kali menekan **Import ke VITASHA** di Studio Bridge.
2. **External RAM Replace (`textureReplace`, `0 GB` RPF, Aman Savedata) & Hybrid Cold `part_id` Engine:**
   - Tinggal import dari **Studio Web UI (`Import ke VITASHA`)** atau taruh folder paket `<DecalName>/` (`mod_manifest.json` + `.png`) di `VODKA/VITASHA/` — tanpa menyuntik part baru ke RPF dan tanpa rebuild `packs.rpf` / `story000.rpf`.
   - **Auto-Clone Sekali + Swap In-Place Instan (`IS_ENTITY_A_MISSION_ENTITY`):** Saat berada di mobil Story/Personal yang tersimpan ke savegame, `Apply [Enter / A]` otomatis membuat 1 **Sandbox Clone** (menyalin seluruh `256+` part cat/velg/bodykit & membiarkan mobil aslimu 100% utuh). Setelah di dalam Sandbox Clone atau mobil spawn sementara (`!IsEntityAMissionEntity`), **`Apply` maupun `Revert [Del / Y]` langsung mengganti `part_id` dingin (`FindColdPreviewPart` + tracker cache VRAM `g_hot_diff_hashes`) secara instan (`<0.1s`) di tempat** — sehingga baik mobil polos seperti *Sultan* maupun *Elegy* setelah Pin/Unpin langsung terganti visualnya dan langsung kembali ke Yago/polos saat di-`Revert`, tanpa menyentuh savedata!
   - **Auto-Detect Studio Update:** Memantau timestamp folder `VITASHA/` setiap 1,5 detik; paket baru/revisi dari Studio otomatis muncul dan slot yang sedang aktif langsung disinkronkan ulang di RAM.
   - **Pin Auto-Load on Start (`[P]` / `[RT/R2]`):** Menyimpan paket favorit di `vitasha_config.json` (`pinned_package`) agar otomatis aktif ~0,3 detik setelah `VITASHA.asi` dimuat sebelum savegame men-stream tekstur mobil ke VRAM.
3. **Bootstrap & Config (`VITASHA/vitasha_config.json`):**
   - Mengatur `expected_game_build`, `offline_only`, `prefer_dds`, `allow_part_edits` (default **`false`** agar `addVehiclePart`/`removeVehiclePart` tidak pernah mengubah slot mobil di savedata meski ada `part_id` lama), `toggle_key` (default `"F12"`), `toggle_pad_combo` (default `"RB+DPAD_DOWN"` / `"R1+Down"`), `pinned_package`, `auto_apply_pinned`, dan `register_vicemenu` (default `false` agar `F4` tetap bersih).

## Cara Build dengan CMake (Visual Studio / MSVC)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Output:
- `asi/build/Release/VITASHA.asi` — letakkan di folder `mods/` runner VODKA atau larp.
- `asi/build/Release/vitasha_asi_probe.exe` — tool CLI untuk menguji scan folder `VITASHA/<DecalName>/` secara offline.
