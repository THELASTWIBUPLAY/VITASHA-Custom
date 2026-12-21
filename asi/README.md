# VITASHA.asi (C++17 Loader Skeleton)

Kerangka plugin `.asi` untuk **VODKA** dan **larp** (GTA 6 Xbox Series `1.0.2.1`, offline story only).

## Fitur yang Sudah Tersedia
1. **First-Run Bootstrap (`BootstrapVitashaDirectory`):** Saat pertama kali dijalankan di folder runner, otomatis membuat folder `VITASHA/` dan `VITASHA/vitasha_config.json`.
2. **Package Scanner (`ScanVitashaPackages`):** Memindai `VITASHA/<DecalName>/mod_manifest.json`, memverifikasi `offline_only == true` dan `game_build == "1.0.2.1"`, serta memprioritaskan `.dds` bila tersedia (fallback ke `.png`).
3. **Runtime Hook Interface (`IRuntimeTextureHook`):** Abstraksi untuk menyambungkan SDK hook VODKA/larp lokal milikmu (`RegisterVehicleLivery`) tanpa menyertakan binary atau memory offset game di repositori.

## Cara Build dengan CMake (Visual Studio / MSVC atau MinGW-w64)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Output:
- `asi/build/Release/VITASHA.asi` — letakkan di folder plugin/mods runner VODKA atau larp.
- `asi/build/Release/vitasha_asi_probe.exe` — tool CLI untuk menguji scan folder `VITASHA/<DecalName>/` secara offline.
