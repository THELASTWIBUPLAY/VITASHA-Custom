# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll` >= `0.25.0`, teruji dengan `0.36.0`)**.

## Fitur Utama (`v0.7.4` — Early-Boot Pin + Cold-Slot Preview Clone, 0% Mutasi Savedata)
1. **Menu Drawer Khusus (`F12` atau Controller `RB+Down` / `R1+Down`, bebas bentrok `F4` ViceMenu, `F5–F10` VODKA/larp, & `F11` Garage):**
   - Panel floating Direct2D khusus (`drawGradient`, `drawRect`, `drawTextFont`, `drawImage` thumbnail PNG real-time) dengan navigasi **Keyboard** (`Up`/`Down`/`Left`/`Right`/`Enter`/`R`/`Del`/`P`/`C`/`F5`/`F12`), **Mouse** (`click`/`scroll`), dan **Controller Xbox & PlayStation** (`getPadState` + `getPadKind` + `holdGamePad` asimetris agar `DPAD_DOWN` normal tetap mulus).
   - Kontrol Controller saat drawer terbuka: `D-Pad Up/Down` / `Left Stick` navigasi list, `D-Pad Left/Right` filter mobil aktif vs semua, `A/Cross` Apply Live, `X/Square` Respawn Clean Car, `Y/Triangle` Revert Original, `RT/R2` Pin Auto-Load saat start game, `LT/L2` No RoofWing, `RB/R1` Rescan, `B/Circle` Tutup, serta **Right Stick** tetap bebas untuk memutar kamera mobil.
   - Memblokir input game sementara menu terbuka (`inputOwnerPush` + `holdGamePad` anti-bleed) agar tombol aksi tidak memicu keluar mobil / rem / HUD game.
2. **External RAM Replace (`textureReplace`, `0 GB` RPF, Aman Savedata) & Auto-Sync:**
   - Tinggal import dari **Studio Web UI (`Import ke VITASHA`)** atau taruh folder paket `<DecalName>/` (`mod_manifest.json` + `.png`) di `VODKA/VITASHA/` — tanpa menyuntik part baru ke RPF dan tanpa rebuild `packs.rpf` / `story000.rpf`.
   - **Auto-Detect Studio Update:** Memantau timestamp folder `VITASHA/` setiap 1,5 detik; paket baru/revisi dari Studio otomatis muncul dan slot yang sedang aktif langsung disinkronkan ulang di RAM.
   - **Pin Auto-Load on Start (`[P]` / `[RT/R2]`):** Menyimpan paket favorit di `vitasha_config.json` (`pinned_package`) agar otomatis aktif setiap kali game dibuka.
   - **Early-Boot Pin Auto-Load:** Paket yang di-Pin (`[P / RT]`) di-arm via worker thread ~0,3 detik setelah `VITASHA.asi` dimuat (sebelum savegame sempat men-stream tekstur mobil ke VRAM).
   - **Cold-Slot `Preview Clone [R / X]` (`FindColdPreviewPart` + `256+` parts):** Memasang part slot dingin/uncached hanya di mobil clone sementara (`new_car`) agar `textureReplace` langsung aktif (`reads > 0`) meski tekstur mobil aslimu sudah berada di cache VRAM—tanpa pernah menyentuh atau menghapus mobil pribadimu (`car`).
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
