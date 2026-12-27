# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll` >= `0.25.0`, teruji dengan `0.34.0`)**.

## Fitur Utama (`v0.6.0` — External RAM Swap, Save-Safe 0 GB + Controller Xbox/PS)
1. **Menu Drawer Khusus (`F6` atau Controller `LB+Down` / `L1+Down`, bebas bentrok `F4` ViceMenu, `F7` First Person, & `F8` VODKA FPS):**
   - Panel floating Direct2D khusus (`drawGradient`, `drawRect`, `drawTextFont`, `drawImage` thumbnail PNG real-time) dengan navigasi **Keyboard** (`Up`/`Down`/`Enter`/`R`/`Del`/`C`/`F5`/`F6`), **Mouse** (`click`/`scroll`), dan **Controller Xbox & PlayStation** (`getPadState` + `getPadKind` + `holdGamePad`).
   - Kontrol Controller saat drawer terbuka: `D-Pad` / `Left Stick` navigasi list, `A/Cross` Apply Live, `X/Square` Respawn Clean Car, `Y/Triangle` Revert Original, `LT/L2` No RoofWing, `RB/R1` Rescan, `B/Circle` Tutup, serta **Right Stick** tetap bebas untuk memutar kamera mobil.
   - Memblokir input game sementara menu terbuka (`inputOwnerPush` + `holdGamePad` anti-bleed) agar tombol aksi tidak memicu keluar mobil / rem / HUD game.
2. **External RAM Replace (`textureReplace`, `0 GB` RPF, Aman Savedata):**
   - Tinggal import dari **Studio Web UI (`Import ke VITASHA`)** atau taruh folder paket `<DecalName>/` (`mod_manifest.json` + `.png`) di `VODKA/VITASHA/` — tanpa menyuntik part baru ke RPF dan tanpa rebuild `packs.rpf` / `story000.rpf`.
   - Mendukung **semua 115 kendaraan** secara seragam cukup lewat `target_hash` (+ `target_store` otomatis) dari slot livery bawaan mana saja yang dipilih user di Studio, tanpa pembatasan donor slot tertentu.
   - Mendukung **`Refresh Car`** (`spawnVehicle` salinan mobil dengan part bawaan utuh) untuk memecah cache tekstur ~60 detik bila mengganti PNG di slot yang sedang terpasang.
3. **Bootstrap & Config (`VITASHA/vitasha_config.json`):**
   - Mengatur `expected_game_build`, `offline_only`, `prefer_dds`, `toggle_key` (default `"F6"`), `toggle_pad_combo` (default `"LB+DPAD_DOWN"` / `"L1+DOWN"`, bisa diisi combo custom atau `"NONE"`), dan `register_vicemenu` (default `false` agar `F4` tetap bersih).

## Cara Build dengan CMake (Visual Studio / MSVC)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Output:
- `asi/build/Release/VITASHA.asi` — letakkan di folder `mods/` runner VODKA atau larp.
- `asi/build/Release/vitasha_asi_probe.exe` — tool CLI untuk menguji scan folder `VITASHA/<DecalName>/` secara offline.
