# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll` >= `0.25.0`, teruji dengan `0.36.0`)**.

## Fitur Utama (`v0.7.3` — Smart Auto-Match + Safe Preview Clone, 0% Mutasi Savedata)
1. **Menu Drawer Khusus (`F12` atau Controller `RB+Down` / `R1+Down`, bebas bentrok `F4` ViceMenu, `F5–F10` VODKA/larp, & `F11` Garage):**
   - Panel floating Direct2D khusus (`drawGradient`, `drawRect`, `drawTextFont`, `drawImage` thumbnail PNG real-time) dengan navigasi **Keyboard** (`Up`/`Down`/`Left`/`Right`/`Enter`/`R`/`Del`/`P`/`C`/`F5`/`F12`), **Mouse** (`click`/`scroll`), dan **Controller Xbox & PlayStation** (`getPadState` + `getPadKind` + `holdGamePad` asimetris agar `DPAD_DOWN` normal tetap mulus).
   - Kontrol Controller saat drawer terbuka: `D-Pad Up/Down` / `Left Stick` navigasi list, `D-Pad Left/Right` filter mobil aktif vs semua, `A/Cross` Apply Live, `X/Square` Respawn Clean Car, `Y/Triangle` Revert Original, `RT/R2` Pin Auto-Load saat start game, `LT/L2` No RoofWing, `RB/R1` Rescan, `B/Circle` Tutup, serta **Right Stick** tetap bebas untuk memutar kamera mobil.
   - Memblokir input game sementara menu terbuka (`inputOwnerPush` + `holdGamePad` anti-bleed) agar tombol aksi tidak memicu keluar mobil / rem / HUD game.
2. **External RAM Replace (`textureReplace`, `0 GB` RPF, Aman Savedata) & Auto-Sync:**
   - Tinggal import dari **Studio Web UI (`Import ke VITASHA`)** atau taruh folder paket `<DecalName>/` (`mod_manifest.json` + `.png`) di `VODKA/VITASHA/` — tanpa menyuntik part baru ke RPF dan tanpa rebuild `packs.rpf` / `story000.rpf`.
   - **Auto-Detect Studio Update:** Memantau timestamp folder `VITASHA/` setiap 1,5 detik; paket baru/revisi dari Studio otomatis muncul dan slot yang sedang aktif langsung disinkronkan ulang di RAM.
   - **Pin Auto-Load on Start (`[P]` / `[RT/R2]`):** Menyimpan paket favorit di `vitasha_config.json` (`pinned_package`) agar otomatis aktif setiap kali game dibuka.
   - Mendukung **Smart Equipped-Slot Auto-Match (`ResolvePartTextureBinding` + `part_hash_map.tsv`)**: membaca part livery yang *sudah terpasang* di mobilmu secara read-only lalu langsung menargetkan hash tekstur slot itu di RAM tanpa `addVehiclePart` / `removeVehiclePart`.
   - Mendukung **`Preview Clone [R / X]`** (`spawnVehicle` mobil clone sementara 4,2 m di depan tanpa menyentuh/menghapus mobil pribadimu maupun savegame), sehingga stiker langsung terlihat meski tekstur lama masih tersimpan di VRAM atau mobil belum ber-livery.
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
