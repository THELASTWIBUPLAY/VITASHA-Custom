# ITASHA Custom Studio & Importer Pipeline

Web-based decal/livery tuning studio and preset/importer pipeline targeting **GTA 6 Xbox Series build `1.0.2.1`** (**VODKA** and **larp**), for **offline story** mode only.

> **Content & Compliance Notice:** This repository does **not** include original game asset dumps, runner binaries, or API keys. All included UV references (`samples/reference-vehicle-uv/`) are synthetic.

---

## Project Structure

```text
core/
  schema/      # JSON Schemas (manifest, recipe, mod_manifest, backup_meta), TS types, PNG parser/encoder, SHA-256 & validators
  byok/        # Uniform BYOK AI adapters (mock-local, openai-compatible, stability-compatible) + local-only KeyStore
importer/      # Pre-flight validator, default dry-run, backup_meta.json snapshots, VODKA/larp staging & 1-click revert CLI
studio/        # Web Studio UI (Normalized 2D canvas, UV mirror, 2048/4096 baker, Three.js 3D previewer, BYOK panel)
asi/           # C++17 VITASHA.asi loader skeleton & runtime texture hook interfaces
samples/       # Synthetic UV reference + valid & invalid presets for negative testing
tests/         # Unit & integration tests (core schema, importer + fixtures, byok, studio engine & mesh filter)
```

---

## Running Tests & Verification

```bash
npm install
npm run typecheck
npm test
```

To run only the core schema & importer pipeline tests:

```bash
npm run test:core
```

---

## Using the Importer CLI (VODKA & larp)

The default mode is **`--dry-run`** (no files are written to any runner `mods` folder).

### 1. List Vehicles, Runners & Validate Packages

```bash
npm run importer -- vehicles
npm run importer -- runners
npm run importer -- validate-preset samples/valid-preset
npm run importer -- validate-export tests/fixtures/export-valid
```

### 2. Dry-Run & Staging (`--apply`)

```bash
# Dry-run (safe: runs pre-flight checks & prints planned operations)
npm run importer -- import tests/fixtures/export-valid --runner vodka --mods-root ./mock_mods/vodka

# Add --strict-registry to reject any vehicle_id outside VEHICLE_REGISTRY
npm run importer -- import tests/fixtures/export-valid --runner vodka --mods-root ./mock_mods/vodka --strict-registry --apply
npm run importer -- import tests/fixtures/export-valid --runner larp --mods-root ./mock_mods/larp --apply
```

### 3. 1-Click Revert

```bash
# Revert using the latest backup snapshot in <mods-root>/.itasha_backups
npm run importer -- revert ./mock_mods/vodka

# Or target a specific backup_meta.json file
npm run importer -- revert ./mock_mods/vodka/.itasha_backups/<backup_id>/backup_meta.json
```

### 4. Post-Export DDS / DX10 Conversion

```bash
# Built-in RGBA8_SRGB DDS packaging (no external tool required)
npm run importer -- convert-dds tests/fixtures/export-valid --out ./dds_out

# Or delegate BC7_SRGB compression to a user-provided local texconv.exe
npm run importer -- convert-dds tests/fixtures/export-valid --out ./dds_out --format BC7_SRGB --texconv C:\tools\texconv.exe
```

---

## Running Studio UI

```bash
# Development mode (http://localhost:5173)
npm run studio

# Optional: start Local Importer Bridge (127.0.0.1:47832) for 1-click Dry-Run / Apply / Revert from Studio UI
npm run bridge

# Production build
npm run studio:build
```

### Studio Features
- **Normalized 2D Layer Canvas (`0.0`–`1.0`):** Upload PNG/SVG/WebP decals, drag/scale/rotate, blend modes, opacity, lock/visibility, synchronized slider + numeric transform/blend inputs, aspect-preserving `Fit to Zone`, automatic layer relocation when switching `UV Zone` or loading a new `uv_zones.json`, and symmetric UV mirroring (`body_left` ↔ `body_right`).
- **3D Previewer & Local BYO Mesh/UV Support:**
  - Built-in synthetic reference coupe plus local BYO loaders for `uv_zones.json` (with optional `rotation_deg`, `flip_x`, `flip_y`), `UV PNG` wireframe overlays, and `.glb`/`.gltf` meshes.
  - Supports an optional gitignored local vehicle library (`studio/public/local_vehicles/index.json`) for automatic/one-click loading of user-calibrated local meshes without committing game assets to Git.
  - Skinned-mesh filtering (`studio/src/engine/meshFilter.ts`) isolates exterior painted body panels from wheels, glass, lights, interior, engine, underbody, and `chassis` tubs, shares unified car-wide bounds across multi-primitive GLBs, and supports `Auto`, `Planar`, and `Raw glTF UV0 (Strict)` modes.
- **Exporter:** Separates `.g6decal` source projects (`manifest.json`, `recipe.json`, `preview.png`, `assets/`) from export packages (`mod_manifest.json`, `textures/<slot>_diff.png`, optional `_mask.png`), with full `sha256` checksums.

---

## VODKA / larp Compatibility & `.asi` Skeleton

- Validated target build: **`1.0.2.1`** (`offline_only: true`). Exports targeting a different `game_build` or with `offline_only !== true` are rejected during pre-flight checks.
- Both `vodka` and `larp` stage decals into a uniform layout: `VITASHA/<mod_id>/textures/<slot>_diff.png` (+ `.dds` when `--dds` is enabled), `mod_manifest.json`, and runner descriptors (`vodka_slot_<slot>.json` / `larp_slot_<slot>.json`).
- **`.asi` Plugin Skeleton (`asi/`):** See [asi/README.md](asi/README.md) for the C++17 `VITASHA.asi` skeleton (first-run `VITASHA/` folder creation, `VITASHA/<Decal>/` scanner, and `IRuntimeTextureHook` interface).
- **Out of scope / external:** Native RPF9 archive loader/injector hooks and official VODKA/larp SDK headers for build `1.0.2.1` (must be linked against the user's local SDK).

---

## BYOK AI Security

- API keys are stored **strictly locally in the browser (`window.localStorage`)** via `ByokKeyStore`, displayed masked in the UI, and can be cleared at any time with the **Clear** button.
- No Studio backend ever receives or stores API keys; `openai-compatible` and `stability-compatible` adapters send requests directly from the client to the user's chosen provider endpoint.
- AI-generated outputs are treated as regular local assets with `sha256` checksums and optional provenance metadata (`ai_assisted`, `prompt_hash`, `mask_ref`, `provider_id`)—API keys are never written into `manifest.json`, `recipe.json`, or `mod_manifest.json`.
