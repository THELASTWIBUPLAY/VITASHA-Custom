# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll` >= `0.25.0`, teruji dengan `0.34.0`)**.

## Fitur Utama (`v0.5.0` — External RAM Swap, 0 GB RPF Rebuild)
1. **Menu Drawer Khusus (`F6`, tidak memenuhi `F4` ViceMenu, `F7` First Person, maupun `F8` VODKA FPS):**
   - Panel floating Direct2D khusus (`drawGradient`, `drawRect`, `drawTextFont`, `drawImage` thumbnail PNG real-time) dengan navigasi keyboard (`Up`/`Down`/`Enter`/`R`/`Del`/`F5`/`F7`) dan mouse (`click` / `scroll`).
   - Memblokir input game sementara menu terbuka (`inputOwnerPush`) agar kamera/kontrol tidak bentrok.
2. **External Runtime Swap (`textureReplace` + `addVehiclePart`, 0 GB RPF):**
   - Tinggal taruh folder paket `<DecalName>/` berisi `mod_manifest.json` + `.png` `2048×2048` di `VODKA/VITASHA/` — tanpa rebuild `packs.rpf` / `story000.rpf`.
   - Memakai donor slot **non-anime** bawaan kendaraan secara default sehingga livery anime/Guffy bawaan tetap aman:
     - `elegy`: `0x379DB02E` (*Willie Bespoke*, maskless `b9f8a5b64d66f739`)
     - `sultan`: `0x3854D4F0` (*Grease Nation Rally*, maskless `666ebf72da910eb6`) ↔ rotasi otomatis `0x5FC83147` (`45eea8864df5c2f1`)
   - Mendukung **`Refresh Car [R]`** (`spawnVehicle` salinan mobil dengan part & livery baru di posisi pemain) untuk memecah cache tekstur ~60 detik bila mengganti PNG di slot yang sama.
3. **Bootstrap & Config (`VITASHA/vitasha_config.json`):**
   - Mengatur `expected_game_build`, `offline_only`, `prefer_dds`, `toggle_key` (default `"F6"`), dan `register_vicemenu` (default `false` agar `F4` tetap bersih).

## Cara Build dengan CMake (Visual Studio / MSVC)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Output:
- `asi/build/Release/VITASHA.asi` — letakkan di folder `mods/` runner VODKA atau larp.
- `asi/build/Release/vitasha_asi_probe.exe` — tool CLI untuk menguji scan folder `VITASHA/<DecalName>/` secara offline.
