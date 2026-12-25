# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll`)**.

## Fitur yang Sudah Tersedia (`v0.4.0`)
1. **First-Run Bootstrap (`BootstrapVitashaDirectory`):** Otomatis membuat folder `VITASHA/` dan `VITASHA/vitasha_config.json` (`expected_game_build`, `offline_only`, `prefer_dds`, `auto_uninstall_conflicts`) di folder runner.
2. **Package Scanner (`ScanVitashaPackages`):** Memindai `VITASHA/<DecalName>/` secara terurut alfabetis untuk `mod_manifest.json` dan/atau `vicerpf-mod.json`, memverifikasi `offline_only == true` dan `game_build` sesuai config, mengekstrak `target_hash` 16-hex, serta memprioritaskan `.dds` bila `prefer_dds == true` (fallback ke `.png`).
3. **Integrasi ViceMenu (`F4` -> `Plugins` -> `VITASHA Livery Studio`):**
   - Mendaftarkan halaman & submenu per paket via `menuPageAdd` / `menuItemAdd` (melalui `GetProcAddress` dari `ViceHook.dll`, tanpa dependensi `.lib` statis).
   - **Activate Livery (Auto-Switch):** Menjalankan `rpfModInstall`, serta otomatis meng-uninstall mod `vitasha-*` lain yang bentrok pada `target_hash` yang sama terlebih dahulu (`rpfModUninstall` -> chained `rpfModInstall`) bila `auto_uninstall_conflicts == true`.
   - **Rescan VITASHA/ & Refresh Mods**, **Uninstall Livery**, **Uninstall All Active VITASHA Mods**, **Inspect Current Vehicle Parts (Log)** (`getVehicleParts`), dan **List Installed RPF Mods (Log)** (`rpfModList`).

## Cara Build dengan CMake (Visual Studio / MSVC)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Output:
- `asi/build/Release/VITASHA.asi` — letakkan di folder `mods/` runner VODKA atau larp.
- `asi/build/Release/vitasha_asi_probe.exe` — tool CLI untuk menguji scan folder `VITASHA/<DecalName>/` secara offline.
