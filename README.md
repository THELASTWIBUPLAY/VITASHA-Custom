# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.5.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.5.0` Alpha)**
> This project is still under active development. Features, schemas, and tooling may change frequently.

> **Disclaimer:**
> This mod is designed to work on a **NON-OFFICIAL** port of GTA VI on PC.
> It may be unstable or not work properly.
>
> This mod contains:
> – No files belonging to Rockstar Games
> – No port or files required for a port
> – No bypassing of anti-piracy protections

---

## Overview

Web-based decal/livery tuning studio and mod importer pipeline targeting **GTA VI Xbox Series build `1.0.2.1`** (**VODKA** / **larp** via `vicerpf` & `vicerpf-modloader`), for **offline story** mode only.

### What's New in `v0.5.0`
- **Full `115 / 115` Vehicle Stock Hash Mapping:** `scripts/extract_vehicles.py` now parses extracted `vehicle_metadata.rpf` (`<vehicle>/vehicleinfostr.zmt.xml` `_0xB07176AB` / `_0xD62C0436` pairs) alongside `vicerpf names textures` (`texture-labels.tsv`) and silhouette IoU fallback — resolving diffuse/mask slots and stock preview thumbnails for all `115` local vehicles (including partial decals like `paragon`, `iota`, `zorrusso`, `emperor`, and `ruiner`).
- **Native `TEXCOORD_2`, Per-Panel `uv_zones.json` & Cab-Over Classification Fix:** `extract_vehicles.py` & `importer/bridge.ts` auto-detect the newest `vicerpf.exe` (`vicerpf 0.15.0` tested), read native `TEXCOORD_2` directly from `vicerpf 0.10+` `.glb` exports (with `.zft` fallback), fix cab-over/truck panel normals (`iota`), and write contiguous per-panel bounding boxes (`hood`, `roof`, `trunk`, `body_left`, `body_right`, `front_bumper`, `rear_bumper`, `spoiler`, `full_uv`) into each car's `uv_zones.json`.
- **Studio Vehicle-Switching Fit, "Starter" Reset & Bridge Health Indicator:** Switching vehicles cleanly remaps matching zones and re-anchors missing zones onto available panels; the Layers bar adds 1-click **Fit** and **Starter** controls, and the Importer Bridge badge shows the detected `vicerpf` version from `/health`.
- **Standalone Decal Slot Research (`vicerpf 0.15.0` Offline Prototype):** Verified offline via `vicerpf mod check` (`0 errors`) that appending a new `_0xB07176AB` + `_0x0CAEF606` (`0x46268FEE`) record into `sultan/vehicleinfo.zmt.xml` & `sultan/vehicleinfostr.zmt.xml` paired with an added `<hash>.png` in `ttdb_vehicles_loose_0_1.ttpf` validates cleanly without overwriting stock liveries (live in-game verification of added metadata slots remains future work).
- **Updated Toolchain Sync:** Tested against **`vicerpf 0.15.0`**, **`vicerpf_mods.dll v0.2.7`**, and **`ViceHook 0.34.0`**, with rebuilt `VITASHA.asi` deployed to `VODKA`.

### Highlights from `v0.4.0` & `v0.3.0`
- **Pro 2D Canvas Manipulation & 3D Paint Finish Presets (`v0.4.0`):** Scroll-wheel **2D Zoom** (`100%–800%`), **Space+Drag / Middle-Drag Pan**, on-canvas resize/rotate handles, **Aspect Ratio Lock**, **3D Finish** presets (**Glossy**, **Satin**, **Matte**, **Metallic**), layered `.svg` / `.zip` template packs, and `VITASHA.asi` Auto-Switch / Rescan menu actions.
- **Local Vehicle UV2 Extractor (`v0.3.0`):** Extracts `*_hi.zft` → UV2-patched `.glb`, color-coded 3D-panel wireframes/heatmaps, and `2048×2048` / `4096×4096` transparent GFX templates with Anti-Fringe Bake & `vicerpf` `.zip` packaging.

### Prerequisites & Current Limitations (WIP)

- **Requires [`vicerpf`](https://github.com/0x000NULL/vicerpf):** You need `vicerpf` installed locally to:
  1. **Extract & load vehicle assets** via `npm run extract-vehicles -- --game <GTA6_DIR> --match-hashes` (`.zft` → `.glb` + `UV2` templates into gitignored `studio/public/local_vehicles/`), and
  2. **Pack, export `.zip`, & install baked mods** into your `VODKA` / `larp` `mods` folder (`vicerpf mod init` / `install` / `zip` / `list`).
- **Loose Texture Replacement:** In-game rendering works end-to-end across vehicles whose stock diffuse/mask hashes are mapped automatically or entered manually (16-hex); native standalone modkit slot injection remains a future research target.

---

## Project Structure

```text
core/
  schema/      # JSON Schemas (manifest, recipe, mod_manifest, backup_meta), TS types, PNG parser/encoder, SHA-256 & validators
  byok/        # Uniform BYOK AI adapters (mock-local, openai-compatible, stability-compatible) + local-only KeyStore
importer/      # Local Importer Bridge (127.0.0.1:47832), vicerpf loose-mod pack/install, dry-run, snapshots & 1-click revert
studio/        # Web Studio UI (2D UV canvas, UV Heatmap, 3D Wireframe, Three.js 3D previewer, BYOK & Bridge panels)
asi/           # C++17 VITASHA.asi loader skeleton & runtime texture hook interfaces
samples/       # Synthetic UV reference + valid & invalid presets for negative testing
tests/         # Unit & integration tests (core schema, importer + fixtures, byok, studio engine & mesh filter)
```

*(Note: `studio/public/local_vehicles/` is gitignored; users supply or extract their own local `.glb` / UV templates from their own legal dump.)*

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

## Running Studio UI & Bridge

```bash
# 1. Start the Web Studio UI (http://localhost:5173)
npm run studio

# 2. Start the Local Importer Bridge (http://127.0.0.1:47832) for 1-click Dry-Run / Apply / vicerpf Install
npm run bridge

# Production build
npm run studio:build
```

### Using the Importer CLI (VODKA & larp)

The default mode is **`--dry-run`** (no files are written to any runner `mods` folder).

```bash
npm run importer -- vehicles
npm run importer -- runners
npm run importer -- validate-preset samples/valid-preset
npm run importer -- validate-export tests/fixtures/export-valid
npm run importer -- import tests/fixtures/export-valid --runner vodka --mods-root ./mock_mods/vodka --apply
npm run importer -- revert ./mock_mods/vodka
```

---

## Credits & Acknowledgments

- **Tooling:** Uses external CLI integration with [`vicerpf`](https://github.com/0x000NULL/vicerpf) by `0x000NULL` for local archive inspection, `.zft` → `.glb` conversion, and `VODKA` / `larp` (`vicerpf-modloader`) mod deployment. No `vicerpf` binaries or source files are bundled in this repository.
- **Game Assets:** No original game models, textures, or RPF files are distributed here. Users provide or extract local meshes from their own copy.
- **Studio & Pipeline Code:** Built by `THELASTWIBUPLAY`.
