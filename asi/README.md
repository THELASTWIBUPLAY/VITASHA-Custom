# VITASHA.asi (C++17 ViceHook Plugin)

Plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only), terintegrasi dengan **ViceHook (`ViceHook.dll`)**.

## Fitur yang Sudah Tersedia
1. **First-Run Bootstrap (`BootstrapVitashaDirectory`):** Otomatis membuat folder `VITASHA/` dan `VITASHA/vitasha_config.json` di folder runner.
2. **Package Scanner (`ScanVitashaPackages`):** Memindai `VITASHA/<DecalName>/` yang berisi `mod_manifest.json` dan/atau `vicerpf-mod.json`, memverifikasi `offline_only == true` dan `game_build == "1.0.2.1"`, serta memprioritaskan `.dds` bila tersedia (fallback ke `.png`).
3. **Integrasi ViceMenu (`F4` -> `Plugins` -> `VITASHA Livery Studio`):**
   - Mendaftarkan halaman & submenu per paket via `menuPageAdd` / `menuItemAdd` (melalui `GetProcAddress` dari `ViceHook.dll`, tanpa dependensi `.lib` statis).
   - Tombol **Install / Activate Livery** (`rpfModInstall`) dan **Uninstall Livery** (`rpfModUninstall`) dengan polling status job ke notifikasi + `VITASHA/vitasha.log`.
   - Tombol **Inspect Current Vehicle Parts (Log)** (`getVehicleParts`) dan **List Installed RPF Mods (Log)** (`rpfModList`) untuk debugging part ID kendaraan aktif.

## Cara Build dengan CMake (Visual Studio / MSVC)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Output:
- `asi/build/Release/VITASHA.asi` — letakkan di folder `mods/` runner VODKA atau larp.
- `asi/build/Release/vitasha_asi_probe.exe` — tool CLI untuk menguji scan folder `VITASHA/<DecalName>/` secara offline.
