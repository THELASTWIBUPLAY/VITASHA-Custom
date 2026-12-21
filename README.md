# ITASHA Custom Studio & Importer Pipeline

Studio tuning decal/livery berbasis web + pipeline preset & importer untuk target **GTA 6 Xbox Series build `1.0.2.1`** (**VODKA** dan **larp**), khusus mode **offline story**.

> **Catatan Konten & Kepatuhan:** Repositori ini **tidak** menyertakan dump aset asli game, binary runner, maupun kunci API. Seluruh sampel UV (`samples/reference-vehicle-uv/`) bersifat sintetis.

---

## Struktur Proyek

```text
core/
  schema/      # JSON Schema (manifest, recipe, mod_manifest, backup_meta), tipe TS, PNG parser/encoder, SHA-256 & validator
  byok/        # Adapter BYOK seragam (mock-local, openai-compatible, stability-compatible) + local-only KeyStore
importer/      # Pre-flight validator, dry-run default, snapshot backup_meta.json, staging VODKA/larp & 1-click revert CLI
studio/        # Web Studio UI (Kanvas 2D ternormalisasi, UV mirror, Baker 2048/4096, Preview 3D Three.js, BYOK Panel)
samples/       # Referensi UV sintetis + preset valid & preset invalid untuk negative testing
tests/         # Unit & integration test (core schema, importer + fixtures, byok, studio engine)
```

---

## Menjalankan Test & Verifikasi

```bash
npm install
npm run typecheck
npm test
```

Untuk menjalankan hanya test pipeline inti & importer (Fase 2–3):

```bash
npm run test:core
```

---

## Menggunakan Importer CLI (VODKA & larp)

Mode default adalah **`--dry-run`** (tidak menulis file apa pun ke folder `mods` runner).

### 1. Cek Daftar Kendaraan, Runner & Validasi Paket

```bash
npm run importer -- vehicles
npm run importer -- runners
npm run importer -- validate-preset samples/valid-preset
npm run importer -- validate-export tests/fixtures/export-valid
```

### 2. Dry-Run & Staging (`--apply`)

```bash
# Dry-run (aman, hanya pre-flight & rencana operasi)
npm run importer -- import tests/fixtures/export-valid --runner vodka --mods-root ./mock_mods/vodka

# Tambah --strict-registry untuk menolak vehicle_id di luar VEHICLE_REGISTRY
npm run importer -- import tests/fixtures/export-valid --runner vodka --mods-root ./mock_mods/vodka --strict-registry --apply
npm run importer -- import tests/fixtures/export-valid --runner larp --mods-root ./mock_mods/larp --apply
```

### 3. 1-Click Revert

```bash
# Revert menggunakan backup terbaru di <mods-root>/.itasha_backups
npm run importer -- revert ./mock_mods/vodka

# Atau menunjuk langsung file backup_meta.json tertentu
npm run importer -- revert ./mock_mods/vodka/.itasha_backups/<backup_id>/backup_meta.json
```

### 4. Konversi Post-Export ke DDS / DX10

```bash
# Built-in RGBA8_SRGB DDS packaging (tanpa tool eksternal)
npm run importer -- convert-dds tests/fixtures/export-valid --out ./dds_out

# Atau delegasikan kompresi BC7_SRGB ke texconv lokal milik user
npm run importer -- convert-dds tests/fixtures/export-valid --out ./dds_out --format BC7_SRGB --texconv C:\tools\texconv.exe
```

---

## Menjalankan Studio UI

```bash
# Mode pengembangan (http://localhost:5173)
npm run studio

# Opsional: jalankan Local Importer Bridge (127.0.0.1:47832) untuk 1-klik Dry-Run / Apply / Revert dari UI Studio
npm run bridge

# Build produksi
npm run studio:build
```

Fitur Studio:
- **Kanvas Layer 2D ternormalisasi (`0.0`–`1.0`)**: upload PNG/SVG/WebP, drag/scale/rotate, opacity, blend mode, lock/visibility, serta mirror simetris antar-zona (`body_left` ↔ `body_right`).
- **Viewport 3D Preview**: mesh coupe referensi sintetis dengan live texture bake + toggle UV zones, bleed margin, dan wireframe.
- **Exporter**: memisahkan `.g6decal` (project preset) dan paket export (`mod_manifest.json` + `textures/<slot>_diff.png` + opsional `_mask.png`), lengkap dengan checksum `sha256`.

---

## Batas Kompatibilitas VODKA / larp & Plugin `.asi`

- Target build tervalidasi: **`1.0.2.1`** (`offline_only: true`). Export dengan `game_build` berbeda atau `offline_only !== true` ditolak pada pre-flight check.
- Baik `vodka` maupun `larp` men-stage decal ke folder seragam `VITASHA/<mod_id>/textures/<slot>_diff.png` (+ `.dds` jika `--dds` aktif), `mod_manifest.json`, dan deskriptor runner (`vodka_slot_<slot>.json` / `larp_slot_<slot>.json`).
- **Kerangka Plugin `.asi` (`asi/`):** Lihat [asi/README.md](file:///c:/Users/KiriHiro/Documents/VITASHA-Custom/asi/README.md) untuk kerangka C++17 `VITASHA.asi` (first-run pembuatan folder `VITASHA/`, scanner `VITASHA/<Decal>/`, dan interface `IRuntimeTextureHook`).
- **Cakupan di luar repositori (belum tertutup):** hook native RPF9 archive loader/injector serta header SDK resmi VODKA/larp untuk build `1.0.2.1` (harus disambungkan dengan SDK lokal milik user).

---

## Keamanan API Key BYOK

- API key disimpan **lokal di browser (`window.localStorage`)** melalui `ByokKeyStore`, ditampilkan dalam bentuk ter-masking, dan dapat dihapus kapan saja melalui tombol **Clear**.
- Tidak ada backend studio yang menerima atau menyimpan API key; adapter `openai-compatible` dan `stability-compatible` mengirim request langsung dari klien ke endpoint provider pilihan user.
- Asset hasil AI diperlakukan sebagai aset biasa dengan `sha256` dan metadata opsional (`ai_assisted`, `prompt_hash`, `mask_ref`, `provider_id`)—tanpa pernah menyertakan API key di `manifest.json`, `recipe.json`, atau `mod_manifest.json`.
