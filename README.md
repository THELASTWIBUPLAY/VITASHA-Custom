# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.4.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.4.0` Alpha)**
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

### What's New in `v0.4.0`
- **Pro 2D Canvas Manipulation & 3D Paint Finish Presets:** Scroll-wheel **2D Zoom** (`100%–800%`), **Space+Drag / Middle-Drag Pan**, interactive **On-Canvas Corner Resize Handles** & **Rotation Knob** (`Shift` snaps `15°`), **Aspect Ratio Lock** toggle (`Scale X ↔ Scale Y`), quick **Center in Zone**, and live **3D Finish** presets (**Glossy**, **Satin**, **Matte**, **Metallic**).
- **Layered SVG & Multi-Layer PNG Template Packs:** Download layered vector **`.svg`** templates (`layer_01_grid_256px`, `layer_02_panel_zone_tints`, `layer_03_uv_wireframe_seams`, `layer_04_panel_labels_and_arrows`) or full **Layered `.zip`** packs (separated grid, zone tint, wireframe seams, callout labels, composite PNG, vector SVG + guide README) directly from the sidebar or **UV Templates Gallery**—including built-in Reference Coupe templates when offline/static.
- **Expanded Auto-Hash Coverage & Multi-Slot Override:** `npm run extract-vehicles -- --match-hashes` now scans both **`2048×2048` and `1024×1024`** textures across `ttdb_vehicles.ttpf` + `ttdb_vehicles_loose_*.ttpf` (matching 30 vehicles / 50 candidate slots across the local dump) with a **Stock Livery Hash Slot** dropdown in the Bridge panel for 1-click slot selection.
- **`VITASHA.asi` C++17 ViceHook Upgrades:** Deterministic alphabetical package sorting, `vitasha_config.json` `auto_uninstall_conflicts` preference, automatic `16-hex` hash inference from `data/`, **Activate Livery (Auto-Switch)** to uninstall conflicting `vitasha-*` mods before `rpfModInstall`, plus **Rescan VITASHA/ & Refresh Mods** and **Uninstall All Active VITASHA Mods** actions in ViceMenu (`asi/build/Release/VITASHA.asi`).

### Highlights from `v0.3.0`
- **Local Vehicle UV2 Extractor (`npm run extract-vehicles`):** Extracts `*_hi.zft` → UV2-patched `.glb`, color-coded 3D-panel wireframes/heatmaps (`Hood`, `Roof`, `Left`, `Right`, `Trunk`, `Front`, `Rear`), and `2048×2048` / `4096×4096` transparent GFX templates.
- **Anti-Fringe Bake Polish & Shareable Mod `.zip` Export:** **Mask Cutoff**, **Anti-Fringe RGB Edge Bleed**, live **Mask Preview**, **Undo / Redo**, **Saved Presets** (IndexedDB), and `vicerpf mod zip` / `list` / `uninstall` management.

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
